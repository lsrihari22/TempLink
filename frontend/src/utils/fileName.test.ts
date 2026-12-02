import { describe, expect, it } from 'vitest'
import { MAX_NAME_LENGTH, fileNameProblem, splitName } from './fileName'

describe('file names', () => {
  it('splits off the extension (and only the last one)', () => {
    expect(splitName('report.pdf')).toEqual({ base: 'report', ext: '.pdf' })
    expect(splitName('archive.tar.gz')).toEqual({ base: 'archive.tar', ext: '.gz' })
    expect(splitName('README')).toEqual({ base: 'README', ext: '' })
    expect(splitName('.env')).toEqual({ base: '.env', ext: '' })
  })

  it('accepts normal names, rejects empty, forbidden and too-long ones', () => {
    expect(fileNameProblem('Goa trip 2026')).toBeNull()
    expect(fileNameProblem('résumé (final)')).toBeNull()
    expect(fileNameProblem('   ')).toBe('Enter a name.')
    for (const bad of ['a/b', 'a\b', 'what?', 'x:y', '<tag>', 'pipe|d', 'quote"d', 'star*']) {
      expect(fileNameProblem(bad)).toMatch(/can’t contain/)
    }
    expect(fileNameProblem('x'.repeat(MAX_NAME_LENGTH + 1))).toMatch(/under/)
  })
})
