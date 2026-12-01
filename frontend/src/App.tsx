import { useEffect, useRef, useState } from 'react'
import { Routes, Route, Link, useLocation } from 'react-router-dom'
import FileUpload from './components/FileUpload'
import FileDownload from './components/FileDownload'
import LinkManager from './components/LinkManager'
import type { UploadData } from '@templink/shared/types'

const STORAGE_KEY = 'templink:lastUpload'

function loadLastUpload(): UploadData | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as UploadData
    // Forget links that have already expired.
    if (new Date(parsed.expiresAt).getTime() <= Date.now()) {
      localStorage.removeItem(STORAGE_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

const App = () => {
  const [lastUpload, setLastUpload] = useState<UploadData | null>(loadLastUpload)
  const location = useLocation()
  const prevPath = useRef(location.pathname)

  // Coming back to "/" from a download page starts fresh.
  useEffect(() => {
    if (location.pathname === '/' && prevPath.current !== '/') {
      setLastUpload(null)
    }
    prevPath.current = location.pathname
  }, [location.pathname])

  // Keep localStorage in sync (so a refresh preserves the share links).
  useEffect(() => {
    try {
      if (lastUpload) localStorage.setItem(STORAGE_KEY, JSON.stringify(lastUpload))
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* storage unavailable (private mode) - fine */
    }
  }, [lastUpload])

  return (
    <div className="mx-auto max-w-3xl p-6">
      <header className="mb-6">
        <Link to="/" className="text-2xl font-bold text-gray-900">
          TempLink
        </Link>
        <p className="text-sm text-gray-500">Share a file with a link that expires.</p>
      </header>
      <Routes>
        <Route
          path="/"
          element={
            <div className="space-y-6">
              <FileUpload onSuccess={setLastUpload} />
              <LinkManager upload={lastUpload} />
            </div>
          }
        />
        <Route path="/:token" element={<FileDownload />} />
        <Route path="*" element={<div>Not found</div>} />
      </Routes>
    </div>
  )
}

export default App
