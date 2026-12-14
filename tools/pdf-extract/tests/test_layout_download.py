import hashlib
import http.client
import io
import json
import urllib.error
from pathlib import Path

import pytest

from pdf_extract import cli, layout


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def target(root: Path) -> Path:
    return root / layout.REPO.split('/')[1] / layout.REVISION / 'model.onnx'


def opener(monkeypatch, fn):
    monkeypatch.delenv('HF_ENDPOINT', raising=False)
    calls = []

    def urlopen(url, timeout=None):
        calls.append((url, timeout))
        return fn(url)

    monkeypatch.setattr(layout.urllib.request, 'urlopen', urlopen)
    return calls


def test_downloads_once_and_checks_the_hash(tmp_path, monkeypatch):
    body = b'onnx bytes'
    monkeypatch.setattr(layout, 'SHA256', hashlib.sha256(body).hexdigest())
    calls = opener(monkeypatch, lambda url: FakeResponse(body))
    path = layout.model_path(tmp_path)
    assert path == target(tmp_path) and path.read_bytes() == body
    assert layout.model_path(tmp_path) == path
    assert len(calls) == 1 and calls[0][1] == layout.DOWNLOAD_TIMEOUT
    assert list(path.parent.iterdir()) == [path]


def test_uses_the_mirror_in_hf_endpoint(tmp_path, monkeypatch):
    calls = opener(monkeypatch, lambda url: FakeResponse(b'x'))
    monkeypatch.setenv('HF_ENDPOINT', 'https://mirror.example/')
    with pytest.raises(layout.ModelDownloadError, match='mirror.example: the file it sent'):
        layout.model_path(tmp_path)
    assert calls[0][0].startswith(f'https://mirror.example/{layout.REPO}/resolve/')


@pytest.mark.parametrize('error, reason', [
    (urllib.error.URLError('Tunnel connection failed: 403 Forbidden'),
     'Tunnel connection failed: 403 Forbidden'),
    (urllib.error.HTTPError('u', 404, 'Not Found', {}, None), 'HTTP 404 Not Found'),
    (urllib.error.URLError(TimeoutError()), 'no response for 60 seconds'),
    (TimeoutError('timed out'), 'no response for 60 seconds'),
])
def test_explains_a_failed_download(tmp_path, monkeypatch, error, reason):
    def fail(url):
        raise error

    opener(monkeypatch, fail)
    with pytest.raises(layout.ModelDownloadError) as info:
        layout.model_path(tmp_path)
    message = str(info.value)
    assert message.startswith(f"Couldn't download the PDF layout model from huggingface.co: {reason}.")
    assert layout.model_url() in message and str(target(tmp_path)) in message
    assert 'Traceback' not in message


def test_removes_the_partial_file_when_the_connection_drops(tmp_path, monkeypatch):
    class Dropping(FakeResponse):
        def read(self, n=-1):
            if self.tell():
                raise http.client.IncompleteRead(b'')
            return super().read(4)

    opener(monkeypatch, lambda url: Dropping(b'partial bytes'))
    with pytest.raises(layout.ModelDownloadError, match='closed before the download finished'):
        layout.model_path(tmp_path)
    assert list(target(tmp_path).parent.iterdir()) == []


def test_a_hash_mismatch_keeps_nothing(tmp_path, monkeypatch):
    opener(monkeypatch, lambda url: FakeResponse(b'tampered'))
    with pytest.raises(layout.ModelDownloadError, match='not the pinned'):
        layout.model_path(tmp_path)
    assert list(target(tmp_path).parent.iterdir()) == []


def test_cli_prints_the_reason_as_json_and_exits_3(tmp_path, monkeypatch, capsys):
    def run(args):
        raise layout.ModelDownloadError("Couldn't download the PDF layout model from huggingface.co: x.")

    monkeypatch.setattr(cli, 'run', run)
    assert cli.main(['outline', str(tmp_path / 'book.pdf')]) == 3
    last = capsys.readouterr().err.strip().splitlines()[-1]
    assert json.loads(last) == {'error': "Couldn't download the PDF layout model from huggingface.co: x."}
