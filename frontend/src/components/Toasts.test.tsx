import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useToast } from '../hooks/useToast'
import ToastProvider, { TOAST_MS } from './Toasts'

function Trigger() {
  const toast = useToast()
  return (
    <button type="button" onClick={() => toast({ title: 'Link copied', description: 'Paste it anywhere.' })}>
      go
    </button>
  )
}

describe('toasts', () => {
  afterEach(() => vi.useRealTimers())

  it('shows a message and hides it again after a few seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    )
    await user.click(screen.getByRole('button', { name: 'go' }))
    expect(screen.getByRole('status')).toHaveTextContent('Link copied')
    expect(screen.getByText('Paste it anywhere.')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(TOAST_MS + 10)
    })
    expect(screen.queryByText('Link copied')).not.toBeInTheDocument()
  })

  it('can be dismissed, and keeps at most three on screen', async () => {
    const user = userEvent.setup()
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    )
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole('button', { name: 'go' }))
    expect(screen.getAllByRole('status')).toHaveLength(3)
    await user.click(screen.getAllByRole('button', { name: 'Dismiss' })[0])
    expect(screen.getAllByRole('status')).toHaveLength(2)
  })

  it('is harmless outside a provider', async () => {
    render(<Trigger />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'go' })) // no crash
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
