import { createFakeProvider, type FakeProvider } from '@corvus/provider-testing/fake'
import type { TurnStreamEvent } from '@corvus/shared/chat'
import { openMemoryDb } from '../store/db.ts'
import { type AppDependencies, createApp } from './app.ts'

export function fakeChatProvider(): FakeProvider & { fastModeBlockedReason: string | null } {
  const provider: FakeProvider & { fastModeBlockedReason: string | null } = Object.assign(
    createFakeProvider({
      id: 'fake-provider',
      label: 'Fake Provider',
      models: [
        {
          id: 'default',
          label: 'Default',
          note: 'Default model',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          fastMode: true,
        },
        { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'medium', 'high'] },
      ],
      fastModeUnavailable: (): string | null => provider.fastModeBlockedReason,
    }),
    { fastModeBlockedReason: null },
  )
  return provider
}

export function parseSSEEvents(raw: string): TurnStreamEvent[] {
  const lines = raw.split('\n')
  const events: TurnStreamEvent[] = []
  for (const line of lines) {
    if (line.startsWith('data: ')) {
      const jsonStr = line.slice('data: '.length).trim()
      if (jsonStr) {
        events.push(JSON.parse(jsonStr) as TurnStreamEvent)
      }
    }
  }
  return events
}

export function createTestApp(overrides: Partial<AppDependencies> = {}) {
  const db = overrides.db ?? openMemoryDb()
  const app = createApp({
    db,
    providers: [],
    watchers: new Map(),
    startWatcher: async () => {},
    ...overrides,
  })
  return { db, app }
}
