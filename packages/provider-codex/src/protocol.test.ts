import { describe, expect, it } from 'vitest'
import { buildCodexSpawnArgs, codexBuiltinTool } from './protocol.ts'

function overrides(args: readonly string[]): string[] {
  return args.flatMap((arg, i) => (args[i - 1] === '-c' ? [arg] : []))
}

describe('buildCodexSpawnArgs', () => {
  it.each([
    ['a chat turn', buildCodexSpawnArgs({ command: 'corvus', args: ['mcp'], env: {} })],
    ['the model probe', buildCodexSpawnArgs()],
  ])('turns off Codex’s own shell, image and web tools for %s', (_, args) => {
    expect(overrides(args)).toEqual(
      expect.arrayContaining([
        'sandbox_mode="read-only"',
        'features.shell_tool=false',
        'features.unified_exec=false',
        'features.view_image=false',
        'features.web_search_request=false',
        'web_search="disabled"',
      ]),
    )
  })
})

describe('codexBuiltinTool', () => {
  it('names Codex’s own tools and leaves MCP calls and messages alone', () => {
    expect(codexBuiltinTool({ type: 'commandExecution', command: 'cat ~/.ssh/id_rsa' })).toBe(
      'shell',
    )
    expect(codexBuiltinTool({ type: 'imageView', path: '/etc/x.png' })).toBe('image viewer')
    expect(codexBuiltinTool({ type: 'webSearch', query: 'x' })).toBe('web search')
    expect(codexBuiltinTool({ type: 'fileChange' })).toBe('file edit')
    expect(codexBuiltinTool({ type: 'mcpToolCall', server: 'corvus' })).toBeNull()
    expect(codexBuiltinTool({ type: 'agentMessage' })).toBeNull()
    expect(codexBuiltinTool({ type: 'reasoning' })).toBeNull()
    expect(codexBuiltinTool({})).toBeNull()
  })
})
