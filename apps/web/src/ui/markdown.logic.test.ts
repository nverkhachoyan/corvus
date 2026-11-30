import { describe, expect, it } from 'vitest'
import { headingSlug, remarkLineAnchors } from './markdown.logic.ts'

describe('remarkLineAnchors', () => {
  it('marks blocks and list items with their first source line', () => {
    const tree = {
      type: 'root',
      children: [
        { type: 'paragraph', position: { start: { line: 3 } }, children: [] },
        {
          type: 'list',
          position: { start: { line: 5 } },
          children: [{ type: 'listItem', position: { start: { line: 6 } }, children: [] }],
        },
        { type: 'html', position: { start: { line: 8 } } },
      ],
    }
    remarkLineAnchors()(tree)
    const [p, list, html] = tree.children
    expect(p).toMatchObject({ data: { hProperties: { dataLine: 3 } } })
    expect(list).toMatchObject({ data: { hProperties: { dataLine: 5 } } })
    expect(list?.children?.[0]).toMatchObject({ data: { hProperties: { dataLine: 6 } } })
    expect(html).not.toHaveProperty('data')
  })
})

describe('headingSlug', () => {
  it('matches the anchors GitHub and Astro write', () => {
    expect(headingSlug('Where did my terabyte go?')).toBe('where-did-my-terabyte-go')
    expect(headingSlug('The `stat` structure')).toBe('the-stat-structure')
    expect(headingSlug('ext2/3/4 layout')).toBe('ext234-layout')
  })
})
