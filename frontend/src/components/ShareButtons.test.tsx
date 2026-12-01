import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ShareButtons from './ShareButtons'

const URL_ = 'http://localhost:5173/a1b2c3d4e5f6a7b8c9d0'

describe('ShareButtons', () => {
  afterEach(() => {
    // @ts-expect-error - jsdom has no navigator.share; remove the stub again
    delete navigator.share
  })

  it('uses the system share sheet when the browser has one', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: share, configurable: true })
    render(<ShareButtons url={URL_} title="report.pdf" />)

    await userEvent.setup().click(screen.getByRole('button', { name: 'Share…' }))
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: URL_, title: 'TempLink: report.pdf' }))
    expect(screen.queryByRole('link', { name: 'Email' })).not.toBeInTheDocument()
  })

  it('ignores a cancelled share sheet', async () => {
    Object.defineProperty(navigator, 'share', { value: vi.fn().mockRejectedValue(new Error('AbortError')), configurable: true })
    render(<ShareButtons url={URL_} title="report.pdf" />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Share…' })) // no unhandled error
  })

  it('falls back to Email and WhatsApp links', () => {
    render(<ShareButtons url={URL_} title="3 files" />)
    const email = screen.getByRole('link', { name: 'Email' }).getAttribute('href')!
    expect(email.startsWith('mailto:?subject=TempLink%3A%203%20files&body=')).toBe(true)
    expect(decodeURIComponent(email)).toContain(URL_)
    const whatsapp = screen.getByRole('link', { name: 'WhatsApp' })
    expect(decodeURIComponent(whatsapp.getAttribute('href')!)).toBe(`https://wa.me/?text=3 files: ${URL_}`)
    expect(whatsapp).toHaveAttribute('rel', 'noopener noreferrer')
  })
})
