import { describe, expect, it } from 'vitest'
import { errorMessage } from './errors'

describe('errorMessage', () => {
  it('uses friendly copy for status errors', () => {
    expect(errorMessage({ code: 'EXPIRED', message: 'File has expired' })).toBe('This file has expired.')
    expect(errorMessage({ code: 'FORBIDDEN', message: 'Invalid delete key' })).toBe(
      'You are not allowed to delete this file.',
    )
    expect(errorMessage({ code: 'STORAGE_FULL', message: 'out of space' })).toMatch(/server is full/)
  })

  it("prefers the server's specific message for validation errors", () => {
    expect(errorMessage({ code: 'BAD_REQUEST', message: 'maxDownloads cannot exceed 10' })).toBe(
      'maxDownloads cannot exceed 10',
    )
  })

  it('falls back to friendly copy when a validation error has no message', () => {
    expect(errorMessage({ code: 'BAD_REQUEST', message: '' })).toBe(
      'Invalid request. Please check your inputs and try again.',
    )
  })
})
