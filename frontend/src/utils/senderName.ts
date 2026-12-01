// The uploader's name ("Sri"), remembered in this browser so it's pre-filled next time.
export const SENDER_NAME_KEY = 'templink:senderName'
/** Same limit as the server (backend/src/middleware/validation.ts). */
export const SENDER_NAME_MAX = 60

export function loadSenderName(): string {
  try {
    return localStorage.getItem(SENDER_NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveSenderName(name: string) {
  try {
    if (name) localStorage.setItem(SENDER_NAME_KEY, name)
    else localStorage.removeItem(SENDER_NAME_KEY) // cleared the box = stop remembering
  } catch {
    /* not persisted – fine */
  }
}
