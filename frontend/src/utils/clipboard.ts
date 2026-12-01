/**
 * Copy text to the clipboard.
 *
 * The modern Clipboard API only exists on secure pages (https:// or localhost). When TempLink is
 * opened over the local network (http://192.168.x.x:5173, e.g. from a phone) it's missing, so fall back
 * to the classic trick: select the text in a hidden textarea and run the "copy" command.
 * Resolves to true if copying worked.
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      /* permission denied etc. – try the fallback */
    }
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '') // no on-screen keyboard popping up on phones
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  area.setSelectionRange(0, text.length) // iOS needs an explicit range
  try {
    // Deprecated but still supported everywhere – and the only option on non-secure pages.
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}
