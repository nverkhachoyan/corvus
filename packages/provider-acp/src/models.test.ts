import type { JsonRpcClient } from '@corvus/provider-core/jsonrpc'
import { describe, expect, it } from 'vitest'
import {
  applyAcpModelAndEffort,
  parseAcpConfigOptions,
  parseAcpModelState,
  parseAcpModelsFromConfigOptions,
} from './models.ts'

function createFakeRpcClient(
  handlers: Record<string, (params: unknown) => unknown | Promise<unknown>>,
): {
  client: Pick<JsonRpcClient, 'request'>
  calls: { method: string; params: unknown }[]
} {
  const calls: { method: string; params: unknown }[] = []
  const client: Pick<JsonRpcClient, 'request'> = {
    async request(method: string, params?: unknown) {
      calls.push({ method, params })
      const handler = handlers[method]
      if (!handler) throw new Error(`unexpected method: ${method}`)
      return await handler(params)
    },
  }
  return { client, calls }
}

describe('parseAcpModelState', () => {
  it('returns null for missing or empty model lists', () => {
    expect(parseAcpModelState(null, 'Default note')).toBeNull()
    expect(parseAcpModelState({ availableModels: [] }, 'Default note')).toBeNull()
    expect(parseAcpModelState({ availableModels: [{ name: 'No ID' }] }, 'Default note')).toBeNull()
  })

  it('parses model ids, labels, notes, sorted reasoning efforts, and default entry', () => {
    const models = parseAcpModelState(
      {
        currentModelId: 'model-a',
        availableModels: [
          { id: 'default', name: 'Ignored Default' },
          {
            modelId: 'model-a',
            name: ' Model A ',
            description: ' Primary ',
            _meta: {
              reasoningEfforts: [{ value: 'xhigh' }, 'custom', { value: 'minimal' }, 'medium'],
            },
          },
          { id: 'model-b' },
        ],
      },
      'Provider setting',
    )

    expect(models).toEqual([
      {
        id: 'default',
        label: 'Default · Model A',
        note: 'Provider setting',
        resolved: 'model-a',
        efforts: ['minimal', 'medium', 'xhigh', 'custom'],
      },
      {
        id: 'model-a',
        label: 'Model A',
        note: 'Primary',
        efforts: ['minimal', 'medium', 'xhigh', 'custom'],
      },
      {
        id: 'model-b',
        label: 'model-b',
      },
    ])
  })

  it('collapses effort-suffixed models, applies canonical preference, and maps currentModelId', () => {
    const models = parseAcpModelState(
      {
        currentModelId: 'alpha-max',
        availableModels: [
          { modelId: 'alpha-max', name: 'Alpha (Max)' },
          { modelId: 'alpha-low', name: 'Alpha (Low)', description: 'Fallback note' },
          { modelId: 'alpha-high', name: 'Alpha (High)' },
          { modelId: 'beta-xhigh', name: 'Beta (XHigh)' },
          { modelId: 'beta-med', name: 'Beta (Medium)', description: 'Canonical note' },
          { modelId: 'gamma-custom', name: 'Gamma (Turbo)' },
        ],
      },
      'Setting',
    )

    expect(models).toEqual([
      {
        id: 'default',
        label: 'Default · Alpha',
        note: 'Setting',
        resolved: 'alpha-high',
        efforts: ['low', 'high', 'max'],
      },
      {
        id: 'alpha-high',
        label: 'Alpha',
        note: 'Fallback note',
        efforts: ['low', 'high', 'max'],
      },
      {
        id: 'beta-med',
        label: 'Beta',
        note: 'Canonical note',
        efforts: ['medium', 'xhigh'],
      },
      {
        id: 'gamma-custom',
        label: 'Gamma (Turbo)',
      },
    ])
  })

  it('falls back to plain Default when currentModelId does not match any available model', () => {
    const models = parseAcpModelState(
      {
        currentModelId: 'retired-model',
        availableModels: [{ modelId: 'm1', name: 'M1' }],
      },
      'Setting',
    )
    expect(models?.[0]).toEqual({
      id: 'default',
      label: 'Default',
      note: 'Setting',
      resolved: 'retired-model',
    })
  })
})

describe('parseAcpConfigOptions and parseAcpModelsFromConfigOptions', () => {
  it('flattens flat and grouped config options while skipping malformed entries', () => {
    expect(parseAcpConfigOptions(null)).toEqual([])
    expect(
      parseAcpConfigOptions({
        configOptions: [
          { id: '' },
          {
            id: 'model',
            category: 'model',
            currentValue: 'm2',
            options: [
              { value: 'm1', name: ' Model 1 ', description: ' Fast ' },
              {
                label: 'Pro Group',
                options: [{ value: 'm2', name: 'Model 2' }, { value: '' }],
              },
            ],
          },
        ],
      }),
    ).toEqual([
      {
        id: 'model',
        category: 'model',
        currentValue: 'm2',
        options: [
          { value: 'm1', name: 'Model 1', description: 'Fast' },
          { value: 'm2', name: 'Model 2' },
        ],
      },
    ])
  })

  it('attaches shared efforts from configOptions only when models are not effort-collapsed', () => {
    expect(parseAcpModelsFromConfigOptions({}, 'Note')).toBeNull()

    const plain = parseAcpModelsFromConfigOptions(
      {
        configOptions: [
          {
            id: 'model',
            currentValue: 'm1',
            options: [
              { value: 'm1', name: 'Model One' },
              { value: 'm2', name: 'Model Two' },
            ],
          },
          {
            id: 'effort',
            options: [{ value: 'high' }, { value: 'low' }],
          },
        ],
      },
      'Note',
    )
    expect(plain).toEqual([
      {
        id: 'default',
        label: 'Default · Model One',
        note: 'Note',
        resolved: 'm1',
        efforts: ['low', 'high'],
      },
      { id: 'm1', label: 'Model One', efforts: ['low', 'high'] },
      { id: 'm2', label: 'Model Two', efforts: ['low', 'high'] },
    ])

    const variantBased = parseAcpModelsFromConfigOptions(
      {
        configOptions: [
          {
            id: 'model',
            currentValue: 'm1-low',
            options: [
              { value: 'm1-low', name: 'Model One (Low)' },
              { value: 'm1-high', name: 'Model One (High)' },
              { value: 'plain', name: 'Plain Model' },
            ],
          },
          {
            id: 'thought_level',
            category: 'thought_level',
            options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }],
          },
        ],
      },
      'Note',
    )
    expect(variantBased).toEqual([
      {
        id: 'default',
        label: 'Default · Model One',
        note: 'Note',
        resolved: 'm1-high',
        efforts: ['low', 'high'],
      },
      { id: 'm1-high', label: 'Model One', efforts: ['low', 'high'] },
      { id: 'plain', label: 'Plain Model' },
    ])
  })
})

describe('applyAcpModelAndEffort', () => {
  it('switches model via session/set_model and skips RPC when already on target model', async () => {
    const { client, calls } = createFakeRpcClient({
      'session/set_model': () => ({}),
    })

    const unchanged = await applyAcpModelAndEffort({
      client,
      sessionId: 's1',
      sessionResult: {},
      model: 'm1',
      currentModel: 'm1',
      timeoutMs: 1000,
    })
    expect(unchanged).toBe('m1')
    expect(calls).toEqual([])

    const changed = await applyAcpModelAndEffort({
      client,
      sessionId: 's1',
      sessionResult: {},
      model: 'm2',
      currentModel: 'm1',
      timeoutMs: 1000,
    })
    expect(changed).toBe('m2')
    expect(calls).toEqual([
      { method: 'session/set_model', params: { sessionId: 's1', modelId: 'm2' } },
    ])
  })

  it('falls back to session/set_config_option for model and sets thought_level config option', async () => {
    const { client, calls } = createFakeRpcClient({
      'session/set_model': () => {
        throw new Error('Method not found')
      },
      'session/set_config_option': () => ({}),
    })

    const sessionResult = {
      configOptions: [
        { id: 'model_cfg', category: 'model', options: [{ value: 'm1' }, { value: 'm2' }] },
        {
          id: 'effort_cfg',
          category: 'thought_level',
          options: [{ value: 'low' }, { value: 'high' }],
        },
      ],
    }

    const reported = await applyAcpModelAndEffort({
      client,
      sessionId: 's2',
      sessionResult,
      model: 'm2',
      effort: 'high',
      currentModel: 'm1',
      timeoutMs: 1000,
    })

    expect(reported).toBe('m2')
    expect(calls).toEqual([
      { method: 'session/set_model', params: { sessionId: 's2', modelId: 'm2' } },
      {
        method: 'session/set_config_option',
        params: { sessionId: 's2', configId: 'model_cfg', value: 'm2' },
      },
      {
        method: 'session/set_config_option',
        params: { sessionId: 's2', configId: 'effort_cfg', value: 'high' },
      },
    ])
  })

  it('keeps currentModel and ignores effort errors when all config RPCs fail', async () => {
    const { client } = createFakeRpcClient({
      'session/set_model': () => {
        throw new Error('unsupported')
      },
      'session/set_config_option': () => {
        throw new Error('unsupported')
      },
    })

    const reported = await applyAcpModelAndEffort({
      client,
      sessionId: 's3',
      sessionResult: {
        configOptions: [
          { id: 'model', options: [{ value: 'm1' }, { value: 'm2' }] },
          { id: 'effort', options: [{ value: 'high' }] },
        ],
      },
      model: 'm2',
      effort: 'high',
      currentModel: 'm1',
      timeoutMs: 1000,
    })

    expect(reported).toBe('m1')
  })

  it('resolves effort variants from configOptions or models and returns canonical ID without extra effort RPC', async () => {
    const { client, calls } = createFakeRpcClient({
      'session/set_model': () => ({}),
      'session/set_config_option': () => ({}),
    })

    const sessionResult = {
      configOptions: [
        {
          id: 'model',
          category: 'model',
          currentValue: 'neo-high',
          options: [
            { value: 'neo-low', name: 'Neo (Low)' },
            { value: 'neo-med', name: 'Neo (Medium)' },
            { value: 'neo-high', name: 'Neo (High)' },
          ],
        },
        { id: 'thought_level', category: 'thought_level', options: [{ value: 'low' }] },
      ],
    }

    const reported = await applyAcpModelAndEffort({
      client,
      sessionId: 's4',
      sessionResult,
      model: 'default',
      effort: 'low',
      currentModel: 'neo-high',
      timeoutMs: 1000,
    })

    expect(reported).toBe('neo-med')
    expect(calls).toEqual([
      { method: 'session/set_model', params: { sessionId: 's4', modelId: 'neo-low' } },
    ])
  })
})
