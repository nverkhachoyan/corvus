import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '@corvus/testing/server'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { createFileReads } from '../agent/file-reads.ts'
import { createToolContext } from '../agent/tools.ts'
import { getArtifact, listArtifacts } from '../artifacts/store.ts'
import { createThread } from '../chat/threads.ts'
import { indexSource } from '../index/indexer.ts'
import { addSource } from '../registry.ts'
import { openDb, openMemoryDb } from '../store/db.ts'
import { createMcpServer } from './server.ts'

function firstText(result: Awaited<ReturnType<Client['callTool']>>): string {
  if (!('content' in result) || !Array.isArray(result.content)) {
    throw new Error('Unexpected tool result shape')
  }
  const item = result.content[0]
  if (item?.type !== 'text') {
    throw new Error(`Expected text content item, got ${JSON.stringify(item)}`)
  }
  return item.text
}

describe('mcp server (InMemoryTransport)', () => {
  it('lists all tools with input schemas, runs search, and handles bad refs safely', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-mcp-mem-')
    await writeFile(
      join(folderDir, 'memory.md'),
      '# Paging\n\nVirtual addresses translate through page_table_walk.\n',
    )

    const source = await addSource(db, {
      notebookId: 'default',
      id: 'notes',
      kind: 'folder',
      rootPath: folderDir,
    })
    await indexSource(db, source)

    const server = createMcpServer(createToolContext(db, 'default'))
    const client = new Client({ name: 'corvus-test-client', version: '0.1.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

    try {
      const { tools } = await client.listTools()
      const names = tools.map((t) => t.name).sort()
      expect(names).toEqual([
        'add_flashcards',
        'book_toc',
        'create_podcast',
        'edit_file',
        'git',
        'list',
        'list_annotations',
        'list_review_history',
        'list_study_log',
        'log_study',
        'pin_aside',
        'read',
        'read_explorer',
        'recent_changes',
        'record_recall',
        'record_term_results',
        'record_warmup',
        'render_explorer',
        'rework_flashcard',
        'save_flashcards',
        'save_key_terms',
        'save_quiz',
        'search',
        'set_reading_plan',
        'sources',
        'write_file',
      ])
      expect(tools.find((t) => t.name === 'read')?.annotations?.readOnlyHint).toBe(true)
      expect(tools.find((t) => t.name === 'save_quiz')?.annotations?.readOnlyHint).toBe(false)
      expect(tools.find((t) => t.name === 'git')?.annotations?.readOnlyHint).toBe(false)

      for (const tool of tools) {
        expect(tool.description).toBeTruthy()
        expect(tool.inputSchema.type).toBe('object')
      }

      const searchSchema = tools.find((t) => t.name === 'search')?.inputSchema
      expect(searchSchema?.required).toContain('query')

      const searchResult = await client.callTool({
        name: 'search',
        arguments: { query: 'page_table_walk' },
      })
      expect(searchResult.isError).toBeFalsy()
      expect(firstText(searchResult)).toContain('notes:memory.md#L1-3')

      const badReadResult = await client.callTool({
        name: 'read',
        arguments: { ref: 'unknown:missing.txt' },
      })
      const badReadText = firstText(badReadResult)
      expect(badReadText).toContain('Unknown source: unknown')
    } finally {
      await client.close()
      await server.close()
      db.close()
    }
  })

  it('returns isError: true text when a tool throws unexpectedly', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-mcp-err-')
    await writeFile(join(folderDir, 'a.md'), '# A\n')
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folderDir })

    const server = createMcpServer({
      db,
      notebookId: 'default',
      origin: { threadId: null, model: null },
      fileReads: createFileReads(db, null),
      async loadSource() {
        throw new Error('boom from loadSource')
      },
    })
    const client = new Client({ name: 'corvus-test-client', version: '0.1.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

    try {
      // Force an unexpected throw by closing the DB before calling sources
      db.close()
      const result = await client.callTool({ name: 'sources', arguments: {} })
      expect(result.isError).toBe(true)
      expect(firstText(result).length).toBeGreaterThan(0)
    } finally {
      await client.close()
      await server.close()
    }
  })

  it('saves a quiz through save_quiz with origin and provenance, and rejects bad citations', async () => {
    const db = openMemoryDb()
    const folderDir = await tempDir('corvus-mcp-save-')
    await writeFile(join(folderDir, 'fs.md'), '# Inodes\n\nNames live in directories.\n')
    await addSource(db, { notebookId: 'default', id: 'notes', kind: 'folder', rootPath: folderDir })
    const thread = createThread(db, { notebookId: 'default' })

    const server = createMcpServer(
      createToolContext(db, 'default', { threadId: thread.id, model: 'haiku' }),
    )
    const client = new Client({ name: 'corvus-test-client', version: '0.1.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

    const quiz = (citation: string) => ({
      title: 'Inodes',
      scope: { refs: ['notes:fs.md'] },
      questions: [
        {
          prompt: 'Where do file names live?',
          choices: ['In the inode', 'In directories'],
          answer: 1,
          explanation: 'Directories map names to inodes.',
          citations: [citation],
        },
      ],
    })

    try {
      const bad = await client.callTool({ name: 'save_quiz', arguments: quiz('notes:fs.md#L3-9') })
      expect(bad.isError).toBe(true)
      expect(firstText(bad)).toMatch(/Not saved.*\n- notes:fs\.md#L3-9: line range ends past/s)
      expect(listArtifacts(db, 'default')).toEqual([])

      const invalid = await client.callTool({
        name: 'save_quiz',
        arguments: { ...quiz('notes:fs.md#L3'), questions: [] },
      })
      expect(invalid.isError).toBe(true)

      const ok = await client.callTool({ name: 'save_quiz', arguments: quiz('notes:fs.md#L3') })
      expect(ok.isError).toBeFalsy()
      const id = /\(id ([0-9a-f-]{36})\)/.exec(firstText(ok))?.[1]
      expect(id).toBeDefined()
      const artifact = getArtifact(db, id ?? '')
      expect(artifact).toMatchObject({ kind: 'quiz', model: 'haiku', threadId: thread.id })
      expect(artifact?.provenance).toEqual([
        { sourceId: 'notes', path: 'fs.md', version: expect.stringMatching(/^sha256:/) },
      ])

      const regen = await client.callTool({
        name: 'save_quiz',
        arguments: { ...quiz('notes:fs.md#L3'), title: 'FS v2', replaces: id },
      })
      expect(regen.isError).toBeFalsy()
      expect(firstText(regen)).toMatch(
        new RegExp(
          `Updated quiz "FS v2".*\\(id ${id}\\).*Past attempts and review history were preserved`,
        ),
      )
      expect(getArtifact(db, id ?? '')).toMatchObject({ title: 'FS v2', revision: 2 })
    } finally {
      await client.close()
      await server.close()
    }
  })

  it('omits write tools when readOnly is true', async () => {
    const db = openMemoryDb()
    const server = createMcpServer(createToolContext(db, 'default'), { readOnly: true })
    const client = new Client({ name: 'corvus-ro-test', version: '0.1.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    try {
      const { tools } = await client.listTools()
      const names = tools.map((t) => t.name)
      expect(names).toContain('read')
      expect(names).toContain('search')
      expect(names).not.toContain('edit_file')
      expect(names).not.toContain('write_file')
      expect(names).not.toContain('create_podcast')
      expect(names).not.toContain('save_quiz')
    } finally {
      await client.close()
      await server.close()
    }
  })
})

describe('mcp stdio end-to-end', () => {
  it('spawns cli.ts mcp over stdio, catches up index, serves tools, and exits cleanly', async () => {
    const dataDir = await tempDir('corvus-mcp-data-')
    const sourceDir = await tempDir('corvus-mcp-src-')
    await writeFile(
      join(sourceDir, 'kernel.md'),
      '# Interrupts\n\nAn interrupt descriptor table handles irq_dispatch.\n',
    )

    // Register source without indexing — runMcpStdio must catch up before serving.
    const db = openDb(dataDir)
    try {
      await addSource(db, {
        notebookId: 'default',
        id: 'study',
        kind: 'folder',
        rootPath: sourceDir,
      })
    } finally {
      db.close()
    }

    const cliPath = resolve(fileURLToPath(new URL('../cli.ts', import.meta.url)))
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliPath, 'mcp'],
      env: {
        PATH: process.env.PATH ?? '',
        CORVUS_DATA_DIR: dataDir,
      },
      stderr: 'pipe',
    })
    const client = new Client({ name: 'corvus-stdio-test', version: '0.1.0' })

    await client.connect(transport)
    try {
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name).sort()).toEqual([
        'add_flashcards',
        'book_toc',
        'create_podcast',
        'edit_file',
        'git',
        'list',
        'list_annotations',
        'list_review_history',
        'list_study_log',
        'log_study',
        'pin_aside',
        'read',
        'read_explorer',
        'recent_changes',
        'record_recall',
        'record_term_results',
        'record_warmup',
        'render_explorer',
        'rework_flashcard',
        'save_flashcards',
        'save_key_terms',
        'save_quiz',
        'search',
        'set_reading_plan',
        'sources',
        'write_file',
      ])

      const searchResult = await client.callTool({
        name: 'search',
        arguments: { query: 'irq_dispatch' },
      })
      expect(searchResult.isError).toBeFalsy()
      expect(firstText(searchResult)).toContain('study:kernel.md#L1-3')
    } finally {
      await client.close()
    }
  })
})
