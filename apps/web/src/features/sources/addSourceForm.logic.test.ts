import { describe, expect, it } from 'vitest'
import {
  isRepoAddress,
  parseLines,
  parseRoleGlobs,
  suggestSourceId,
} from './addSourceForm.logic.ts'

describe('suggestSourceId', () => {
  it('takes the last path segment', () => {
    expect(suggestSourceId('/home/me/projects/sysprog')).toBe('sysprog')
    expect(suggestSourceId('~/notes/')).toBe('notes')
  })

  it('slugs it into a valid id', () => {
    expect(suggestSourceId('~/projects/System Programming')).toBe('system-programming')
    expect(suggestSourceId('/srv/_My.Notes_ (2026)')).toBe('my-notes-2026')
    expect(suggestSourceId('/repos/corvus.git')).toBe('corvus')
    expect(suggestSourceId('C:\\Users\\me\\Café')).toBe('cafe')
  })

  it('gives nothing when there is no usable segment', () => {
    expect(suggestSourceId('')).toBe('')
    expect(suggestSourceId('~')).toBe('')
    expect(suggestSourceId('/')).toBe('')
    expect(suggestSourceId('/tmp/___')).toBe('')
  })
})

describe('parseLines', () => {
  it('trims and drops blank lines', () => {
    expect(parseLines(' build/**\r\n\n*.o ')).toEqual(['build/**', '*.o'])
  })
})

describe('parseRoleGlobs', () => {
  it('parses glob=role lines', () => {
    expect(parseRoleGlobs('book/**=reference\nPROGRESS.md = progress')).toEqual({
      ok: true,
      roles: [
        { glob: 'book/**', role: 'reference' },
        { glob: 'PROGRESS.md', role: 'progress' },
      ],
    })
  })

  it('rejects a line without a role or with an unknown one', () => {
    expect(parseRoleGlobs('book/**').ok).toBe(false)
    expect(parseRoleGlobs('=work').ok).toBe(false)
    expect(parseRoleGlobs('a/**=notes').ok).toBe(false)
  })
})

describe('isRepoAddress', () => {
  it('tells a repository address from a path on the server', () => {
    expect(isRepoAddress(' https://github.com/someone/ostep.git')).toBe(true)
    expect(isRepoAddress('http://example.com/repo')).toBe(true)
    expect(isRepoAddress('~/projects/https://odd')).toBe(false)
    expect(isRepoAddress('/srv/notes')).toBe(false)
  })

  it('suggests the repository name as the id', () => {
    expect(suggestSourceId('https://github.com/someone/Ostep-Notes.git')).toBe('ostep-notes')
  })
})
