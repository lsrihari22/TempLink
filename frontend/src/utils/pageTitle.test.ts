import { describe, expect, it } from 'vitest'
import { pageTitle } from './pageTitle'

describe('pageTitle', () => {
  it.each([
    ['/', 'TempLink - temporary file sharing'],
    ['/admin', 'Admin · TempLink'],
    ['/terms/', 'Terms & privacy · TempLink'],
    ['/a1b2c3d4e5f6a7b8c9d0', 'Download files · TempLink'],
    ['/some/where', 'Page not found · TempLink'],
  ])('%s → %s', (path, title) => {
    expect(pageTitle(path)).toBe(title)
  })
})
