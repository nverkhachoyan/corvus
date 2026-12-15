import { expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { formatConsoleArgs } from './consoleGuard.ts'

function Rows({ items }: { items: readonly string[] }) {
  const rows = items.map((item) => {
    // biome-ignore lint/correctness/useJsxKeyInIterable: the missing key is the warning under test
    return <li>{item}</li>
  })
  return <ul>{rows}</ul>
}

it("sees React's development warnings, and a test that mocks console.error opts out", async () => {
  const logged: string[] = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    logged.push(formatConsoleArgs(args))
  })
  try {
    const screen = await render(<Rows items={['a', 'b']} />)
    await expect.element(screen.getByText('b')).toBeVisible()
    expect(logged.join('\n')).toContain('unique "key" prop')
  } finally {
    vi.restoreAllMocks()
  }
})
