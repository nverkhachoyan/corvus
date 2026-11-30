import { describe, expect, it } from 'vitest'
import {
  explorerBlockParams,
  headingSlug,
  type MdNode,
  remarkGuideBlocks,
  remarkLineAnchors,
} from './guideBlocks.logic.ts'

const text = (value: string): MdNode => ({ type: 'text', value })
const paragraph = (...children: MdNode[]): MdNode => ({ type: 'paragraph', children })
const label = (...children: MdNode[]): MdNode => ({
  type: 'paragraph',
  data: { directiveLabel: true },
  children,
})

function run(children: MdNode[]): MdNode[] {
  const tree: MdNode = { type: 'root', children }
  remarkGuideBlocks()(tree)
  return tree.children ?? []
}

describe('remarkGuideBlocks', () => {
  it('turns a check and its answer into a section with a disclosure', () => {
    const [check] = run([
      {
        type: 'containerDirective',
        name: 'check',
        children: [
          paragraph(text('Why?')),
          { type: 'containerDirective', name: 'answer', children: [paragraph(text('Because.'))] },
        ],
      },
    ])
    expect(check?.data?.hName).toBe('section')
    const answer = check?.children?.[1]
    expect(answer?.data?.hName).toBe('details')
    expect(answer?.children?.[0]?.data?.hName).toBe('summary')
  })

  it('numbers a prediction’s options and marks the correct one', () => {
    const option = (name: string, correct: boolean): MdNode => ({
      type: 'containerDirective',
      name: 'option',
      attributes: correct ? { correct: '' } : {},
      children: [label(text(name)), paragraph(text(`${name} feedback`))],
    })
    const [predict] = run([
      {
        type: 'containerDirective',
        name: 'predict',
        children: [paragraph(text('Which?')), option('A', false), option('B', true)],
      },
    ])
    expect(predict?.data?.hProperties).toMatchObject({ dataBlock: 'predict' })
    const [, a, b] = predict?.children ?? []
    expect(a?.data?.hProperties).toMatchObject({
      dataBlock: 'option',
      dataIndex: 0,
      dataCorrect: false,
    })
    expect(b?.data?.hProperties).toMatchObject({
      dataBlock: 'option',
      dataIndex: 1,
      dataCorrect: true,
    })
    expect(b?.children?.[0]?.data?.hName).toBe('span')
  })

  it('gives callouts a known kind and their label as a title', () => {
    const [callout, unknown] = run([
      {
        type: 'containerDirective',
        name: 'callout',
        attributes: { kind: 'misconception' },
        children: [label(text('Wrong idea')), paragraph(text('Body'))],
      },
      { type: 'containerDirective', name: 'callout', attributes: { kind: 'shout' }, children: [] },
    ])
    expect(callout?.data?.hProperties).toMatchObject({ dataKind: 'misconception' })
    expect(callout?.children?.[0]?.data?.hProperties).toEqual({
      className: ['guide-callout-title'],
    })
    expect(unknown?.data?.hProperties).toMatchObject({ dataKind: 'note' })
  })

  it('makes an explorer a card link only for web URLs', () => {
    const [card, bad] = run([
      {
        type: 'leafDirective',
        name: 'interactive',
        attributes: { href: 'https://learn.example/ch06/x/' },
        children: [text('Disk geometry')],
      },
      {
        type: 'leafDirective',
        name: 'interactive',
        attributes: { href: 'javascript:alert(1)' },
        children: [text('Nope')],
      },
    ])
    expect(card?.data?.hName).toBe('a')
    expect(card?.data?.hProperties).toMatchObject({ href: 'https://learn.example/ch06/x/' })
    expect(bad?.data?.hName).toBeUndefined()
  })

  it('makes an explorer block a placeholder with its name and parameters', () => {
    const [block] = run([
      {
        type: 'leafDirective',
        name: 'explorer',
        attributes: { name: 'disk-geometry', focus: 'timing' },
        children: [],
      },
    ])
    expect(block?.data?.hName).toBe('div')
    expect(block?.data?.hProperties).toMatchObject({
      dataBlock: 'explorer',
      dataName: 'disk-geometry',
      dataParams: '{"focus":"timing"}',
    })
  })

  it('turns inline directives back into text, so refs and times survive', () => {
    const [p] = run([
      paragraph(
        text('See sysprog'),
        { type: 'textDirective', name: 'src', children: [] },
        text('/io.c#L3-5 at 10'),
        { type: 'textDirective', name: '30', children: [] },
        text('.'),
      ),
    ])
    expect(p?.children).toEqual([text('See sysprog:src/io.c#L3-5 at 10:30.')])
  })
})

describe('remarkLineAnchors', () => {
  it('marks blocks with their first source line, and the marks survive block transforms', () => {
    const tree: MdNode = {
      type: 'root',
      children: [
        { type: 'paragraph', position: { start: { line: 3 } }, children: [text('Hi')] },
        {
          type: 'containerDirective',
          name: 'callout',
          position: { start: { line: 5 } },
          children: [{ type: 'paragraph', position: { start: { line: 6 } }, children: [] }],
        },
      ],
    }
    remarkLineAnchors()(tree)
    remarkGuideBlocks()(tree)
    const [p, callout] = tree.children ?? []
    expect(p?.data?.hProperties).toEqual({ dataLine: 3 })
    expect(callout?.data?.hProperties).toMatchObject({ dataLine: 5, className: ['guide-callout'] })
    expect(callout?.children?.[0]?.data?.hProperties).toEqual({ dataLine: 6 })
  })
})

describe('headingSlug', () => {
  it('matches the anchors GitHub and Astro write', () => {
    expect(headingSlug('Where did my terabyte go?')).toBe('where-did-my-terabyte-go')
    expect(headingSlug('The `stat` structure')).toBe('the-stat-structure')
    expect(headingSlug('ext2/3/4 layout')).toBe('ext234-layout')
  })
})

describe('explorerBlockParams', () => {
  it('reads the parameters back and ignores anything that is not a string map', () => {
    expect(explorerBlockParams('{"focus":"timing","n":3}')).toEqual({ focus: 'timing' })
    expect(explorerBlockParams('not json')).toEqual({})
    expect(explorerBlockParams('[1]')).toEqual({})
    expect(explorerBlockParams(undefined)).toEqual({})
  })
})
