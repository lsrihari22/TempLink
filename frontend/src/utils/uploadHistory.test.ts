import { afterEach, describe, expect, it } from 'vitest'
import type { UploadData } from '@templink/shared/types'
import { CURRENT_KEY, HISTORY_KEY, LEGACY_KEY, MAX_HISTORY, loadHistoryState, saveHistoryState } from './uploadHistory'
import { renamePasted, shareTitle } from './share'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const HOUR = 3_600_000

function entry(token: string, expiresInHours = 24): UploadData {
  return {
    token,
    links: { relative: { info: '', download: '' } },
    files: [{ id: `${token}-f`, originalName: `${token}.txt`, mimeType: 'text/plain', size: 1 }],
    totalSize: 1,
    expiresAt: new Date(NOW + expiresInHours * HOUR).toISOString(),
    maxDownloads: 1,
    passwordProtected: false,
    deleteKey: 'k',
  }
}

afterEach(() => localStorage.clear())

describe('upload history (My links)', () => {
  it('starts empty and round-trips through localStorage', () => {
    expect(loadHistoryState(NOW)).toEqual({ history: [], currentToken: null })
    saveHistoryState({ history: [entry('a'), entry('b')], currentToken: 'a' })
    const loaded = loadHistoryState(NOW)
    expect(loaded.history.map((u) => u.token)).toEqual(['a', 'b'])
    expect(loaded.currentToken).toBe('a')
  })

  it('folds in the single "last upload" saved by older versions, once', () => {
    const { files, totalSize, ...rest } = entry('old')
    void totalSize
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ ...rest, file: { ...files[0], id: undefined } }))
    const loaded = loadHistoryState(NOW)
    expect(loaded.history.map((u) => u.token)).toEqual(['old'])
    expect(loaded.history[0].files[0].originalName).toBe('old.txt')
    expect(loaded.currentToken).toBe('old') // still shown in the big panel
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull() // converted only once
  })

  it('drops links that ended more than a week ago, and forgets a current token that is gone', () => {
    saveHistoryState({ history: [entry('fresh'), entry('ancient', -8 * 24)], currentToken: 'ancient' })
    const loaded = loadHistoryState(NOW)
    expect(loaded.history.map((u) => u.token)).toEqual(['fresh'])
    expect(loaded.currentToken).toBeNull()
  })

  it(`keeps at most ${MAX_HISTORY} entries`, () => {
    const many = Array.from({ length: MAX_HISTORY + 5 }, (_, i) => entry(`t${i}`))
    saveHistoryState({ history: many, currentToken: null })
    expect(JSON.parse(localStorage.getItem(HISTORY_KEY)!)).toHaveLength(MAX_HISTORY)
    expect(localStorage.getItem(CURRENT_KEY)).toBeNull()
  })

  it('survives corrupted storage', () => {
    localStorage.setItem(HISTORY_KEY, '{not json')
    expect(loadHistoryState(NOW).history).toEqual([])
  })
})

describe('share helpers', () => {
  it('names a share by its file, or by its file count', () => {
    expect(shareTitle([{ originalName: 'a.pdf' }])).toBe('a.pdf')
    expect(shareTitle([{ originalName: 'a' }, { originalName: 'b' }, { originalName: 'c' }])).toBe('3 files')
  })

  it('gives pasted screenshots a unique name but leaves real names alone', () => {
    const pasted = renamePasted(new File(['x'], 'image.png', { type: 'image/png' }))
    expect(pasted.name).toMatch(/^pasted-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.png$/)
    expect(pasted.type).toBe('image/png')
    const normal = new File(['x'], 'holiday.png', { type: 'image/png' })
    expect(renamePasted(normal)).toBe(normal)
  })
})
