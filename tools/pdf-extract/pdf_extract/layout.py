"""Page layout from Heron, Docling's layout model, as its official ONNX export (Apache-2.0).

The model gets the page rendered at 72 dpi and returns labelled boxes in page points. Boxes
below their label's confidence threshold go, and so does a box that mostly repeats or sits
inside a more confident one. What is left is sorted top to bottom (one column).
"""

from __future__ import annotations

import hashlib
import http.client
import os
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pypdfium2 as pdfium
from PIL import Image

REPO = 'docling-project/docling-layout-heron-onnx'
REVISION = '40bde044036bb181c130ddf6c51792187268748f'
SHA256 = '59c81a3a2923042d85034ffc487f8f47e4854117e879aef89b2b9f728fb4922a'
LABELS = ['caption', 'footnote', 'formula', 'list_item', 'page_footer', 'page_header', 'picture',
          'section_header', 'table', 'text', 'title', 'document_index', 'code',
          'checkbox_selected', 'checkbox_unselected', 'form', 'key_value_region']
#: Docling's thresholds per label (LayoutPostprocessor), 0.45 for the rest.
THRESHOLDS = {'caption': 0.5, 'footnote': 0.5, 'formula': 0.5, 'list_item': 0.5,
              'page_footer': 0.5, 'page_header': 0.5, 'picture': 0.5, 'table': 0.5, 'text': 0.5}
#: Heron's labels as the extractor's classes.
CLASSES = {'text': 'text', 'code': 'code', 'formula': 'text', 'footnote': 'footnote',
           'section_header': 'section-header', 'title': 'section-header',
           'page_header': 'page-header', 'page_footer': 'page-footer', 'list_item': 'list-item',
           'caption': 'caption', 'picture': 'picture', 'table': 'table',
           'document_index': 'table', 'form': 'text', 'key_value_region': 'text',
           'checkbox_selected': 'text', 'checkbox_unselected': 'text'}
SIZE = 640
#: Seconds without data before the model download gives up.
DOWNLOAD_TIMEOUT = 60.0


@dataclass
class Box:
    cls: str
    bbox: tuple[float, float, float, float]
    confidence: float
    label: str
    index: int = 0


def models_dir() -> Path:
    base = os.environ.get('XDG_CACHE_HOME') or str(Path.home() / '.cache')
    return Path(base) / 'corvus' / 'models'


class ModelDownloadError(RuntimeError):
    """The layout model isn't cached and couldn't be downloaded; its message is for the user."""


def model_url() -> str:
    base = (os.environ.get('HF_ENDPOINT') or 'https://huggingface.co').rstrip('/')
    return f'{base}/{REPO}/resolve/{REVISION}/model.onnx'


def model_path(root: Path | None = None, timeout: float = DOWNLOAD_TIMEOUT) -> Path:
    """The ONNX file, downloaded once and checked against its sha256."""
    target = (root or models_dir()) / REPO.split('/')[1] / REVISION / 'model.onnx'
    if target.exists():
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    url = model_url()
    # One temporary file per process, so two extractions downloading at once don't interleave.
    tmp = target.with_name(f'model.onnx.{os.getpid()}.part')
    try:
        digest = _download(url, tmp, timeout)
        if digest != SHA256:
            raise ModelDownloadError(_download_message(
                url, target, f'the file it sent has sha256 {digest}, not the pinned {SHA256}'))
        os.replace(tmp, target)
    except (OSError, http.client.HTTPException) as err:
        raise ModelDownloadError(_download_message(url, target, _reason(err, timeout))) from err
    finally:
        tmp.unlink(missing_ok=True)
    return target


def _download(url: str, out: Path, timeout: float) -> str:
    h = hashlib.sha256()
    with urllib.request.urlopen(url, timeout=timeout) as resp, out.open('wb') as f:
        while chunk := resp.read(1 << 20):
            h.update(chunk)
            f.write(chunk)
    return h.hexdigest()


def _reason(err: BaseException, timeout: float) -> str:
    if isinstance(err, urllib.error.HTTPError):
        return f'HTTP {err.code} {err.reason}'
    if isinstance(err, TimeoutError) or isinstance(getattr(err, 'reason', None), TimeoutError):
        return f'no response for {timeout:g} seconds'
    if isinstance(err, urllib.error.URLError):
        return str(err.reason)
    if isinstance(err, http.client.IncompleteRead):
        return 'the connection closed before the download finished'
    return str(err) or type(err).__name__


def _download_message(url: str, target: Path, reason: str) -> str:
    host = urllib.parse.urlsplit(url).hostname or url
    return (f"Couldn't download the PDF layout model from {host}: {reason}. "
            'Extraction needs it once, then works offline. Check the connection or proxy and '
            f'extract again, or download {url} yourself and save it as {target}.')


class Heron:
    def __init__(self, root: Path | None = None, threads: int | None = None) -> None:
        import onnxruntime as ort

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads or min(8, os.cpu_count() or 1)
        opts.log_severity_level = 3
        self.session = ort.InferenceSession(str(model_path(root)), opts,
                                            providers=['CPUExecutionProvider'])

    def detect(self, page: pdfium.PdfPage) -> list[Box]:
        img = page.render(scale=1.0).to_pil().convert('RGB')
        w, h = img.size
        x = np.asarray(img.resize((SIZE, SIZE), Image.BILINEAR), dtype=np.uint8)
        x = x.transpose(2, 0, 1)[None]
        labels, boxes, scores = self.session.run(
            None, {'images': x, 'orig_target_sizes': np.array([[w, h]], dtype=np.int64)})[:3]
        sx, sy = page.get_width() / w, page.get_height() / h
        found = []
        for lab, box, score in zip(labels[0], boxes[0], scores[0]):
            label = LABELS[int(lab)]
            if float(score) < THRESHOLDS.get(label, 0.45):
                continue
            x0, y0, x1, y1 = (float(v) for v in box)
            found.append(Box(CLASSES[label], (max(0.0, x0 * sx), max(0.0, y0 * sy),
                                              min(page.get_width(), x1 * sx),
                                              min(page.get_height(), y1 * sy)),
                             float(score), label))
        return clean_boxes(found)


def area(b: tuple[float, float, float, float]) -> float:
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def intersect(a: tuple[float, float, float, float],
              b: tuple[float, float, float, float]) -> float:
    return area((max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])))


def clean_boxes(boxes: list[Box]) -> list[Box]:
    """Drops a box that mostly repeats a more confident one, or lies mostly inside a more
    confident one, or inside a picture or table (whose text belongs to it). Sorts the rest top
    to bottom, then left to right."""
    kept: list[Box] = []
    boxes = [b for b in boxes if not _is_sidebar(b, boxes)]
    wrappers = [b for b in boxes if b.cls in ('picture', 'table')]
    for b in sorted(boxes, key=lambda b: -b.confidence):
        a = area(b.bbox) or 1.0
        drop = False
        for k in kept:
            inter = intersect(b.bbox, k.bbox)
            iou = inter / (a + area(k.bbox) - inter or 1.0)
            if iou > 0.6 or inter / a > 0.8:
                drop = True
                break
        if not drop and b.cls not in ('picture', 'table'):
            drop = any(w is not b and intersect(b.bbox, w.bbox) / a > 0.8
                       and area(w.bbox) > a for w in wrappers)
        if not drop:
            kept.append(b)
    kept = merge_same_line(kept)
    kept.sort(key=lambda b: (round(b.bbox[1]), b.bbox[0]))
    for i, b in enumerate(kept):
        b.index = i
    return kept


def _is_sidebar(b: Box, boxes: list[Box]) -> bool:
    """A picture with no caption next to it that holds two or more blocks of text is a boxed
    sidebar: its blocks are read, not cropped."""
    if b.cls != 'picture':
        return False
    a = area(b.bbox) or 1.0
    inner = [x for x in boxes if x.cls in ('text', 'section-header', 'list-item', 'code')
             and intersect(x.bbox, b.bbox) > 0.8 * (area(x.bbox) or 1.0)]
    captioned = any(x.cls == 'caption' and (0 <= x.bbox[1] - b.bbox[3] < 40 or 0 <= b.bbox[1] - x.bbox[3] < 40)
                    and min(x.bbox[2], b.bbox[2]) > max(x.bbox[0], b.bbox[0]) for x in boxes)
    return len(inner) >= 2 and not captioned and sum(area(x.bbox) for x in inner) > 0.3 * a


def merge_same_line(boxes: list[Box]) -> list[Box]:
    """Boxes of one class side by side on the same lines (most of the shorter one's height
    shared, less than 24 pt apart) are one box: the model sometimes cuts a line in two."""
    out = list(boxes)
    changed = True
    while changed:
        changed = False
        for i, a in enumerate(out):
            for b in out[i + 1:]:
                if a.cls != b.cls or a.cls in ('picture', 'table', 'page-footer', 'page-header'):
                    continue
                shared = min(a.bbox[3], b.bbox[3]) - max(a.bbox[1], b.bbox[1])
                shorter = min(a.bbox[3] - a.bbox[1], b.bbox[3] - b.bbox[1])
                gap = max(a.bbox[0], b.bbox[0]) - min(a.bbox[2], b.bbox[2])
                if shorter > 0 and shared > 0.6 * shorter and 0 <= gap < 24:
                    a.bbox = (min(a.bbox[0], b.bbox[0]), min(a.bbox[1], b.bbox[1]),
                              max(a.bbox[2], b.bbox[2]), max(a.bbox[3], b.bbox[3]))
                    a.confidence = max(a.confidence, b.confidence)
                    out.remove(b)
                    changed = True
                    break
            if changed:
                break
    return out
