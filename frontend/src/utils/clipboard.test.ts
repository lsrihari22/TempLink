import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './clipboard'

describe('copyText', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('uses the Clipboard API on secure pages (https / localhost)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    expect(await copyText('hello')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('hello')
  })

  it('falls back to a hidden textarea on http:// LAN addresses (no Clipboard API)', async () => {
    vi.stubGlobal('isSecureContext', false)
    let copiedText = ''
    const exec = vi.fn(() => {
      copiedText = (document.activeElement as HTMLTextAreaElement | null)?.value ?? document.querySelector('textarea')!.value
      return true
    })
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true })
    expect(await copyText('http://192.168.31.212:5173/abc')).toBe(true)
    expect(exec).toHaveBeenCalledWith('copy')
    expect(copiedText).toBe('http://192.168.31.212:5173/abc')
    expect(document.querySelector('textarea')).toBeNull() // cleaned up
  })

  it('reports failure when nothing works', async () => {
    vi.stubGlobal('isSecureContext', false)
    Object.defineProperty(document, 'execCommand', { value: vi.fn(() => false), configurable: true })
    expect(await copyText('x')).toBe(false)
  })
})
