import { describe, expect, it } from 'vitest'
import { queryKeys } from './query-keys.ts'

describe('queryKeys', () => {
  it('shares prefixes between collection keys and notebook-scoped keys', () => {
    expect(queryKeys.status('nb-1')).toEqual([...queryKeys.statuses, 'nb-1'])
    expect(queryKeys.overview('nb-1')).toEqual([...queryKeys.overviews, 'nb-1'])
    expect(queryKeys.home('nb-1')).toEqual([...queryKeys.homes, 'nb-1'])
    expect(queryKeys.threads('nb-1')).toEqual([...queryKeys.threadLists, 'nb-1'])
    expect(queryKeys.artifacts('nb-1')).toEqual([...queryKeys.artifactLists, 'nb-1'])
    expect(queryKeys.explorers('nb-1')).toEqual([...queryKeys.explorerLists, 'nb-1'])
    expect(queryKeys.podcasts('nb-1')).toEqual([...queryKeys.podcastLists, 'nb-1'])
    expect(queryKeys.notebookFiles('nb-1')).toEqual([...queryKeys.notebookFileLists, 'nb-1'])
    expect(queryKeys.recalls('nb-1', 'book-1')).toEqual([
      ...queryKeys.recallLists,
      'nb-1',
      'book-1',
    ])
    expect(queryKeys.warmups('nb-1', 'book-1')).toEqual([
      ...queryKeys.warmupLists,
      'nb-1',
      'book-1',
    ])
    expect(queryKeys.terms('nb-1', 'book-1')).toEqual([...queryKeys.termLists, 'nb-1', 'book-1'])
    expect(queryKeys.dueTerms('nb-1')).toEqual([...queryKeys.termLists, 'due', 'nb-1'])
    expect(queryKeys.activity('nb-1', '2026-12-15')).toEqual([
      ...queryKeys.activityLists,
      'nb-1',
      '2026-12-15',
    ])
    expect(queryKeys.activityLists.slice(0, 2)).toEqual([...queryKeys.dueQueues])
    expect(queryKeys.activityDay('nb-1', '2026-12-09').slice(0, 3)).toEqual([
      ...queryKeys.activityLists,
    ])
    expect(queryKeys.asides('nb-1', 'book-1', 'ch01')).toEqual([
      ...queryKeys.asideLists,
      'nb-1',
      'book-1',
      'ch01',
    ])
    expect(queryKeys.annotations('nb-1', { tag: 'confused' })).toEqual([
      ...queryKeys.annotationLists,
      'nb-1',
      { tag: 'confused' },
    ])
    expect(queryKeys.studyLog('nb-1', { kind: 'misconception' })).toEqual([
      ...queryKeys.studyLogLists,
      'nb-1',
      { kind: 'misconception' },
    ])
  })

  it('builds dueQueue keys with default and explicit artifact ids', () => {
    expect(queryKeys.dueQueue('nb-1')).toEqual([...queryKeys.dueQueues, 'nb-1', 'all'])
    expect(queryKeys.dueQueue('nb-1', 'art-1')).toEqual([...queryKeys.dueQueues, 'nb-1', 'art-1'])
  })

  it("keys reading plans on the device's day, under the plan lists", () => {
    expect(queryKeys.plans('nb-1', '2026-12-15')).toEqual([
      ...queryKeys.planLists,
      'nb-1',
      '2026-12-15',
    ])
  })

  it('builds global, file, book, and ingest keys', () => {
    expect(queryKeys.notebooks).toEqual(['notebooks'])
    expect(queryKeys.settings).toEqual(['settings'])
    expect(queryKeys.providers).toEqual(['providers'])
    expect(queryKeys.thread('t-1')).toEqual(['threads', 't-1'])
    expect(queryKeys.threadSourceEdits('t-1')).toEqual(['sourceEdits', 'thread', 't-1'])
    expect(queryKeys.sourceEdit('e-1')).toEqual(['sourceEdits', 'e-1'])
    expect(queryKeys.artifact('a-1')).toEqual(['artifacts', 'a-1'])
    expect(queryKeys.explorer('x-1')).toEqual(['explorers', 'x-1'])
    expect(queryKeys.podcast('p-1')).toEqual(['podcasts', 'p-1'])
    expect(queryKeys.file('src:a.ts')).toEqual(['file', 'src:a.ts'])
    expect(queryKeys.directory('src:dir')).toEqual(['directory', 'src:dir'])
    expect(queryKeys.search('nb-1', 'inode')).toEqual(['search', 'nb-1', 'inode'])
    expect(queryKeys.book('nb-1', 'book-1')).toEqual(['books', 'nb-1', 'book-1'])
    expect(queryKeys.tags('nb-1')).toEqual(['annotations', 'nb-1', 'tags'])
    expect(queryKeys.progress('nb-1', 'book-1')).toEqual(['progress', 'nb-1', 'book-1'])
    expect(queryKeys.bookFlags('nb-1', 'book-1', 'ch01')).toEqual([
      'bookFlags',
      'nb-1',
      'book-1',
      'ch01',
    ])
    expect(queryKeys.bookFixes('nb-1', 'book-1', 'ch01')).toEqual([
      'bookFixes',
      'nb-1',
      'book-1',
      'ch01',
    ])
    expect(queryKeys.ingestJobs).toEqual(['ingest', 'list'])
    expect(queryKeys.ingestJob('job-1')).toEqual(['ingest', 'job-1'])
  })
})
