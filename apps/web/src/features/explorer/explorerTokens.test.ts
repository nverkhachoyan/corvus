import { readFileSync } from 'node:fs'
import { TOKEN_NAMES } from '@corvus/client/explorer-frame'
import { describe, expect, it } from 'vitest'

describe('TOKEN_NAMES', () => {
  it('names only tokens that every theme in tokens.css defines', () => {
    const css = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8')
    const themes = [
      /:root \{([^}]*)\}/,
      /:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/,
      /:root\[data-theme="dark"\] \{([^}]*)\}/,
    ].map((re) => re.exec(css)?.[1] ?? '')
    for (const name of TOKEN_NAMES.filter((n) => n.startsWith('--cat-'))) {
      for (const block of themes) expect(block).toContain(`${name}:`)
    }
    for (const name of TOKEN_NAMES) expect(themes[0]).toContain(`${name}:`)
  })
})
