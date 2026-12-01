import type { UploadData } from '@templink/shared/types'
import { normalizeUpload } from './share'

// "My links": every upload made in this browser, newest first, kept in localStorage (no account).
export const HISTORY_KEY = 'templink:uploads'
/** Token of the upload shown in the big share panel (the rest are listed under "My links"). */
export const CURRENT_KEY = 'templink:current'
/** Older versions remembered only the last upload, under this key. */
export const LEGACY_KEY = 'templink:lastUpload'
export const MAX_HISTORY = 30
/** Entries whose link ended more than this long ago are dropped (the server has purged them anyway). */
const KEEP_ENDED_MS = 7 * 24 * 3_600_000

export type HistoryState = { history: UploadData[]; currentToken: string | null }

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

/** Reads the saved history (and folds in an entry saved by an older version, once). */
export function loadHistoryState(now = Date.now()): HistoryState {
  try {
    const saved = readJson(HISTORY_KEY)
    let history = (Array.isArray(saved) ? saved : []).map(normalizeUpload).filter((u): u is UploadData => u !== null)
    let currentToken = (readJson(CURRENT_KEY) as string | null) ?? null

    const legacy = normalizeUpload(readJson(LEGACY_KEY))
    if (legacy) {
      if (!history.some((u) => u.token === legacy.token)) history = [legacy, ...history]
      currentToken = currentToken ?? legacy.token
      localStorage.removeItem(LEGACY_KEY)
    }

    history = history.filter((u) => new Date(u.expiresAt).getTime() > now - KEEP_ENDED_MS).slice(0, MAX_HISTORY)
    if (currentToken && !history.some((u) => u.token === currentToken)) currentToken = null
    return { history, currentToken }
  } catch {
    return { history: [], currentToken: null } // storage unavailable (private mode): start empty
  }
}

export function saveHistoryState({ history, currentToken }: HistoryState) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY)))
    if (currentToken) localStorage.setItem(CURRENT_KEY, JSON.stringify(currentToken))
    else localStorage.removeItem(CURRENT_KEY)
  } catch {
    /* not persisted – fine */
  }
}
