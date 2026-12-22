import type { ErrorCode } from '@templink/shared/types'

export type UiErrorCode = ErrorCode | 'NETWORK'
export type UiError = { code: UiErrorCode; message: string }

const messages: Record<UiErrorCode, string> = {
  NOT_FOUND: 'No file found for this link.',
  DELETED: 'This file has been deleted.',
  EXPIRED: 'This file has expired.',
  LIMIT_REACHED: 'The download limit for this file has been reached.',
  INVALID_FILE: 'The selected file is not allowed or is too large.',
  BAD_REQUEST: 'Invalid request. Please check your inputs and try again.',
  RATE_LIMITED: 'Too many requests. Please wait a moment and retry.',
  INTERNAL: 'Something went wrong. Please try again later.',
  PASSWORD_REQUIRED: 'This file is password protected.',
  INVALID_PASSWORD: 'Incorrect password. Please try again.',
  FORBIDDEN: 'You are not allowed to delete this file.',
  BURNED: 'This link was set to “burn after reading”. Someone already downloaded it, so the files are gone.',
  REMOVED: 'This link was removed because it was reported for breaking the rules.',
  UNAUTHORIZED: 'Wrong admin key.',
  STORAGE_FULL: 'The server is full right now. Please try again later, when older links have expired.',
  NETWORK: 'Network error. Check your connection and retry.',
}

// Server messages for BAD_REQUEST / INVALID_FILE are specific ("maxDownloads cannot exceed 10"),
// so prefer them there; for everything else use the friendly copy above.
const preferServerMessage = new Set<UiErrorCode>(['BAD_REQUEST', 'INVALID_FILE'])

export function errorMessage(err: UiError): string {
  if (preferServerMessage.has(err.code) && err.message) return err.message
  return messages[err.code] ?? err.message ?? 'Unexpected error'
}
