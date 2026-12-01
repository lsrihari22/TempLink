import { describe, expect, it } from 'vitest'
import { formatBytes, formatDate, formatHours, formatTimeLeft, toLocalInputValue } from './format'

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [512, '512 B'],
    [1536, '1.5 KB'],
    [50 * 1024 * 1024, '50 MB'],
    [3.25 * 1024 ** 3, '3.3 GB'],
  ])('%d bytes -> %s', (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected)
  })

  it('handles missing or invalid sizes (locked files have size null)', () => {
    expect(formatBytes(null)).toBe('Unknown size')
    expect(formatBytes(undefined)).toBe('Unknown size')
    expect(formatBytes(-1)).toBe('Unknown size')
    expect(formatBytes(Number.NaN)).toBe('Unknown size')
  })
})

describe('formatTimeLeft', () => {
  const S = 1000
  const M = 60 * S
  const H = 60 * M
  const D = 24 * H

  it.each([
    [2 * D + 3 * H + 59 * M, '2d 3h'],
    [3 * H + 12 * M, '3h 12m'],
    [12 * M + 5 * S, '12m 05s'],
    [45 * S, '45s'],
    [999, '0s'],
  ])('%d ms -> %s', (ms, expected) => {
    expect(formatTimeLeft(ms)).toBe(expected)
  })

  it('is "expired" at zero, in the past, or for garbage input', () => {
    expect(formatTimeLeft(0)).toBe('expired')
    expect(formatTimeLeft(-5000)).toBe('expired')
    expect(formatTimeLeft(Number.NaN)).toBe('expired')
  })
})

describe('formatHours', () => {
  it('uses days for whole days and pluralises correctly', () => {
    expect(formatHours(24)).toBe('1 day')
    expect(formatHours(168)).toBe('7 days')
    expect(formatHours(1)).toBe('1 hour')
    expect(formatHours(6)).toBe('6 hours')
  })
})

describe('formatDate', () => {
  it('returns "Unknown" for invalid dates', () => {
    expect(formatDate('not a date')).toBe('Unknown')
  })
})

describe('toLocalInputValue', () => {
  it('formats a local date for <input type="datetime-local">', () => {
    expect(toLocalInputValue(new Date(2026, 0, 5, 9, 7))).toBe('2026-01-05T09:07')
  })
})
