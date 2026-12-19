const APPLE_RE = /Mac|iPhone|iPad|iPod/i

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return APPLE_RE.test(navigator.platform || navigator.userAgent)
}

export function modKey(key: string): string {
  return isApplePlatform() ? `⌘${key}` : `Ctrl+${key}`
}

export function modKeyParts(key: string): readonly string[] {
  return isApplePlatform() ? ['⌘', key] : ['Ctrl', key]
}

export function isImeComposing(event: {
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
  isComposing?: boolean
  keyCode?: number
}): boolean {
  const native = event.nativeEvent ?? event
  return Boolean(native.isComposing || native.keyCode === 229)
}
