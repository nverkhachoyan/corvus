/** Copies text to the clipboard with a fallback for non-secure HTTP contexts (e.g. Tailscale). */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const temp = document.createElement('textarea')
      temp.value = text
      temp.setAttribute('readonly', '')
      temp.style.position = 'fixed'
      temp.style.opacity = '0'
      document.body.appendChild(temp)
      temp.select()
      const ok = document.execCommand('copy')
      temp.remove()
      return ok
    } catch {
      return false
    }
  }
}
