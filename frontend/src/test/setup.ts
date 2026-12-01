// Runs before every frontend test file.
// - jest-dom adds DOM matchers such as expect(el).toBeInTheDocument() / toHaveAttribute().
// - cleanup() unmounts whatever the previous test rendered, so tests don't see each other's DOM.
// - jsdom (the fake browser) lacks a few APIs real browsers have; simple stand-ins are added below.
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(() => {
  cleanup()
})

// Image previews use object URLs (URL.createObjectURL). Node provides it; this is only a fallback.
if (!URL.createObjectURL) URL.createObjectURL = vi.fn(() => 'blob:preview')
if (!URL.revokeObjectURL) URL.revokeObjectURL = vi.fn()
