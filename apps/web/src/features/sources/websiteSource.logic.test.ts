import { describe, expect, it } from 'vitest'
import { isWebsiteUrl, suggestWebsiteId } from './websiteSource.logic.ts'

describe('suggestWebsiteId', () => {
  it('takes the last path segment that names something', () => {
    expect(suggestWebsiteId('https://beej.us/guide/bgc/html/')).toBe('bgc')
    expect(suggestWebsiteId('https://beej.us/guide/bgc/html/split/index.html')).toBe('bgc')
    expect(suggestWebsiteId('https://example.com/books/Rust%20Book/intro.html')).toBe('intro')
  })

  it('falls back to the site name', () => {
    expect(suggestWebsiteId('https://go.dev/doc/')).toBe('go')
    expect(suggestWebsiteId('https://www.example.org/')).toBe('example')
  })

  it('gives nothing for what is not a website', () => {
    expect(suggestWebsiteId('')).toBe('')
    expect(suggestWebsiteId('beej.us')).toBe('')
    expect(suggestWebsiteId('file:///etc/passwd')).toBe('')
  })
})

describe('isWebsiteUrl', () => {
  it('takes http and https only', () => {
    expect(isWebsiteUrl('https://beej.us/guide/bgc/html/')).toBe(true)
    expect(isWebsiteUrl(' http://localhost:8080/a ')).toBe(true)
    expect(isWebsiteUrl('ftp://x/y')).toBe(false)
    expect(isWebsiteUrl('beej.us')).toBe(false)
  })
})
