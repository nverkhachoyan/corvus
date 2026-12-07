import type { DatabaseSync } from 'node:sqlite'
import { pickProvider } from '@corvus/provider-core/registry'
import type { ChatProvider } from '@corvus/provider-core/types'
import type {
  BlockAnswerDto,
  BookFixDto,
  BookFlagDto,
  ChapterSplitProposalDto,
  ChapterSplitResultDto,
} from '@corvus/shared/books'
import type { ProviderDto } from '@corvus/shared/providers'
import { Hono } from 'hono'
import { z } from 'zod'
import { askBlock, proposeBookChapterSplits } from '../books/agent.ts'
import {
  agentEditOf,
  listBookFlags,
  listEdits,
  listOverrides,
  setFlagStatus,
} from '../books/flags.ts'
import { bookBlocks } from '../books/meta.ts'
import { overrideBlock, splitBookChapter, undoOverride } from '../books/overrides.ts'
import { getSource, loadSource } from '../registry.ts'
import { resolveNotebookDefault } from '../settings.ts'
import { readBody, routeNotebook, unknownNotebook } from './helpers.ts'

const ApplySplitsSchema = z.object({
  splits: z
    .array(
      z.object({
        block: z.string().regex(/^b[0-9a-f]{6,}$/),
        title: z.string().trim().min(1).max(200),
      }),
    )
    .max(200),
})

export function bookFixRoutes(deps: {
  db: DatabaseSync
  booksDir?: string
  providers: readonly ChatProvider[]
  getDetectedProviders: () => Promise<ProviderDto[]>
}): Hono {
  const app = new Hono()

  app.get('/api/notebooks/:notebookId/books/:id/flags', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const blocks = await bookBlocks(await loadSource(deps.db, id))
      const edits = listEdits(deps.db, id).filter((e) => e.status === 'accepted')
      const flags: BookFlagDto[] = listBookFlags(deps.db, id, {
        chapter: c.req.query('chapter') || undefined,
      }).map((f) => {
        const block = f.blockId ? blocks.get(f.blockId) : undefined
        return {
          id: f.id,
          chapter: f.chapter,
          block: f.blockId,
          file: block?.file ?? null,
          kind: f.kind,
          reason: f.reason,
          pdfPage: f.pdfPage,
          image: f.image,
          status: f.status,
          stale: f.blockHash !== null && block?.hash !== f.blockHash,
          agentEdit: agentEditOf(edits, f.chapter, f.pdfPage),
        }
      })
      return c.json(flags)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/flags/:flagId', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const body = z
      .object({ status: z.enum(['open', 'accepted']) })
      .safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'Expected {"status": "open" | "accepted"}' }, 400)
    try {
      const flag = setFlagStatus(deps.db, id, c.req.param('flagId'), body.data.status)
      return c.json({ id: flag.id, status: flag.status })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/blocks/:block/fix', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    if (!deps.booksDir) return c.json({ error: 'Books are not set up on this server' }, 500)
    const body = z
      .object({ text: z.string().max(200_000), joinAbove: z.boolean().optional() })
      .safeParse(await c.req.json().catch(() => null))
    if (!body.success) {
      return c.json({ error: 'Expected {"text": "...", "joinAbove"?: boolean}' }, 400)
    }
    try {
      const result = await overrideBlock(deps.db, {
        bookId: id,
        blockId: c.req.param('block'),
        text: body.data.text,
        booksDir: deps.booksDir,
        joinAbove: body.data.joinAbove,
      })
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.get('/api/notebooks/:notebookId/books/:id/fixes', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const blocks = await bookBlocks(await loadSource(deps.db, id))
      const fixes: BookFixDto[] = listOverrides(
        deps.db,
        id,
        c.req.query('chapter') || undefined,
      ).map((o) => ({
        id: o.id,
        chapter: o.chapter,
        block: o.blockId,
        file: blocks.get(o.blockId)?.file ?? null,
        createdAt: o.createdAt,
      }))
      return c.json(fixes)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/fixes/:fixId/undo', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    if (!deps.booksDir) return c.json({ error: 'Books are not set up on this server' }, 500)
    try {
      const result = await undoOverride(deps.db, {
        bookId: id,
        overrideId: c.req.param('fixId'),
        booksDir: deps.booksDir,
      })
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/blocks/:block/ask', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const body = z
      .object({ provider: z.string().optional(), model: z.string().optional() })
      .safeParse(await c.req.json().catch(() => ({})))
    if (!body.success)
      return c.json({ error: 'Expected {"provider"?: "...", "model"?: "..."}' }, 400)
    const seeing = deps.providers.filter((p) => p.complete)
    let provider: ChatProvider | undefined
    let model = body.data.model
    if (body.data.provider) {
      provider = seeing.find((p) => p.id === body.data.provider)
      if (!provider) {
        return c.json({ error: `Provider '${body.data.provider}' can't take page images` }, 400)
      }
    } else {
      const choice = resolveNotebookDefault(
        deps.db,
        notebook.id,
        await deps.getDetectedProviders(),
      )?.choice
      provider = seeing.find((p) => p.id === choice?.provider)
      if (provider) model ??= choice?.model
      else {
        try {
          provider = await pickProvider(seeing)
        } catch {
          return c.json({ error: 'No provider that takes page images is available' }, 400)
        }
      }
    }
    try {
      const answer = await askBlock(deps.db, {
        bookId: id,
        blockId: c.req.param('block'),
        provider,
        model: model && model !== 'default' ? model : undefined,
      })
      const dto: BlockAnswerDto = {
        ok: answer.ok,
        reasons: answer.reasons,
        changed: answer.changed,
        text: answer.text,
      }
      return c.json(dto)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/chapters/:chapter/splits/propose', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const body = z
      .object({ provider: z.string().optional(), model: z.string().optional() })
      .safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) {
      return c.json({ error: 'Expected {"provider"?: "...", "model"?: "..."}' }, 400)
    }
    const capable = deps.providers.filter((p) => p.complete)
    let provider: ChatProvider | undefined
    let model = body.data.model
    if (body.data.provider) {
      provider = capable.find((p) => p.id === body.data.provider)
      if (!provider) {
        return c.json(
          { error: `Provider '${body.data.provider}' doesn't support one-shot completions` },
          400,
        )
      }
    } else {
      const choice = resolveNotebookDefault(
        deps.db,
        notebook.id,
        await deps.getDetectedProviders(),
      )?.choice
      provider = capable.find((p) => p.id === choice?.provider)
      if (provider) model ??= choice?.model
      else {
        try {
          provider = await pickProvider(capable)
        } catch {
          return c.json({ error: 'No provider supporting one-shot completions is available' }, 400)
        }
      }
    }
    try {
      const proposal = await proposeBookChapterSplits(deps.db, {
        bookId: id,
        chapter: c.req.param('chapter'),
        provider,
        model: model && model !== 'default' ? model : undefined,
      })
      const dto: ChapterSplitProposalDto = {
        splits: proposal.splits,
        model: proposal.model,
        costUsd: proposal.costUsd,
      }
      return c.json(dto)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/chapters/:chapter/splits', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    if (!deps.booksDir) return c.json({ error: 'Books are not set up on this server' }, 500)
    const parsed = ApplySplitsSchema.safeParse(await readBody(c))
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? 'Expected {"splits": [{"block", "title"}]}' },
        400,
      )
    }
    try {
      const result: ChapterSplitResultDto = await splitBookChapter(deps.db, {
        bookId: id,
        chapter: c.req.param('chapter'),
        splits: parsed.data.splits,
        booksDir: deps.booksDir,
      })
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  return app
}
