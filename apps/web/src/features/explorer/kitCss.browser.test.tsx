import { afterEach, describe, expect, it } from 'vitest'

// corvus.css lays out plain HTML in a built explorer (ADR-0015). These load one kit version's
// sheet in a same-origin frame, so its layout can be measured directly.

const frames: HTMLIFrameElement[] = []

async function kitPage(version: string, body: string, width = 390): Promise<Document> {
  const frame = document.createElement('iframe')
  frame.style.width = `${width}px`
  frame.style.height = '600px'
  frame.srcdoc = `<!doctype html><html><head>
<link rel="stylesheet" href="${window.location.origin}/kit/${version}/corvus.css">
</head><body>${body}</body></html>`
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }))
  document.body.append(frame)
  frames.push(frame)
  await loaded
  const doc = frame.contentDocument
  if (!doc) throw new Error('no frame document')
  return doc
}

function rect(doc: Document, selector: string): DOMRect {
  const el = doc.querySelector(selector)
  if (!el) throw new Error(`no ${selector}`)
  return el.getBoundingClientRect()
}

/** Prompt 2 of the polish evals: each label a column, its name and value spread over the slider. */
const COLUMN_LABEL = `<style>
.g label { display: flex; flex-direction: column; gap: 2px }
.g label span { display: flex; justify-content: space-between }
</style>
<div class="g"><label><span><b id="name">Platters</b> <output id="value">4</output></span>
<input id="slider" type="range" min="1" max="5" value="4"></label></div>`

const ROW_LABEL = `<label><span id="name">Speed</span><input id="slider" type="range"></label>`

describe('Kit corvus.css', () => {
  afterEach(() => {
    for (const frame of frames.splice(0)) frame.remove()
  })

  it('kept v2 as it was: a column label centres and joins its name and value', async () => {
    const doc = await kitPage('v2', COLUMN_LABEL)
    const label = rect(doc, 'label')
    const value = rect(doc, '#value')
    expect(label.right - value.right).toBeGreaterThan(100)
  })

  it('spreads a column label’s name and value, and its slider, across the label in v3', async () => {
    const doc = await kitPage('v3', COLUMN_LABEL)
    const label = rect(doc, 'label')
    const slider = rect(doc, '#slider')
    const name = rect(doc, '#name')
    const value = rect(doc, '#value')
    expect(Math.abs(name.left - label.left)).toBeLessThanOrEqual(1)
    expect(Math.abs(value.right - label.right)).toBeLessThanOrEqual(1)
    expect(slider.width).toBeCloseTo(label.width, 0)
  })

  for (const version of ['v2', 'v3']) {
    it(`keeps a row label’s text centred on its slider in ${version}`, async () => {
      const doc = await kitPage(version, ROW_LABEL, 800)
      const slider = rect(doc, '#slider')
      const range = doc.createRange()
      const text = doc.querySelector('#name')?.firstChild
      if (!text) throw new Error('no label text')
      range.selectNodeContents(text)
      const words = range.getBoundingClientRect()
      expect(words.right).toBeLessThan(slider.left)
      const middle = (r: DOMRect) => r.top + r.height / 2
      expect(Math.abs(middle(words) - middle(slider))).toBeLessThanOrEqual(2)
    })
  }
})
