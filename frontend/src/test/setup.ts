// Runs before every frontend test file.
// - jest-dom adds DOM matchers such as expect(el).toBeInTheDocument() / toHaveAttribute().
// - cleanup() unmounts whatever the previous test rendered, so tests don't see each other's DOM.
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => {
  cleanup()
})
