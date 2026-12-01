import { useEffect, useRef, useState } from 'react'
import { Routes, Route, Link, useLocation } from 'react-router-dom'
import { CircleCheck, ShieldCheck } from 'lucide-react'
import FileUpload from './components/FileUpload'
import FileDownload from './components/FileDownload'
import LinkManager from './components/LinkManager'
import Logo from './components/Logo'
import ThemeToggle from './components/ThemeToggle'
import Card from './components/ui/Card'
import { buttonClasses } from './components/ui/styles'
import type { UploadData } from '@templink/shared/types'
import { normalizeUpload } from './utils/share'

const STORAGE_KEY = 'templink:lastUpload'

function loadLastUpload(): UploadData | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = normalizeUpload(JSON.parse(raw)) // also converts entries saved by older versions
    if (!parsed) return null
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
  // File objects can't go into localStorage; they only live until a refresh (for the previews).
  const [lastFiles, setLastFiles] = useState<File[]>([])
  // Token of an upload made in this visit: its share panel scrolls into view once.
  const [freshToken, setFreshToken] = useState<string | null>(null)
  const [deletedName, setDeletedName] = useState<string | null>(null)
  const location = useLocation()
  const prevPath = useRef(location.pathname)

  // Coming back to "/" from a download page starts fresh.
  useEffect(() => {
    if (location.pathname === '/' && prevPath.current !== '/') {
      setLastUpload(null)
      setLastFiles([])
      setDeletedName(null)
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
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between px-4 pb-6 pt-8 sm:px-6">
        <Link to="/" aria-label="TempLink home" className="rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-600">
          <Logo />
        </Link>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1.5 rounded-full bg-surface/80 px-3 py-1.5 text-xs font-medium text-fg-soft shadow-sm ring-1 ring-line sm:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Links expire automatically
          </span>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pb-12 sm:px-6">
        <Routes>
          <Route
            path="/"
            element={
              <div className="space-y-6">
                <FileUpload
                  onSuccess={(data, files) => {
                    setDeletedName(null)
                    setLastUpload(data)
                    setLastFiles(files)
                    setFreshToken(data.token)
                  }}
                />
                {deletedName && (
                  <p
                    className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300 ring-1 ring-inset ring-emerald-200 dark:ring-emerald-500/30"
                    role="status"
                  >
                    <CircleCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    “{deletedName}” was deleted. Its link no longer works.
                  </p>
                )}
                {/* key: a new upload gets a fresh LinkManager (resets QR/delete state, scrolls once). */}
                <LinkManager
                  key={lastUpload?.token ?? 'none'}
                  upload={lastUpload}
                  files={lastFiles}
                  scrollIntoViewOnMount={lastUpload !== null && lastUpload.token === freshToken}
                  onDeleted={(name) => {
                    setLastUpload(null)
                    setLastFiles([])
                    setDeletedName(name)
                  }}
                />
              </div>
            }
          />
          <Route path="/:token" element={<FileDownload />} />
          <Route
            path="*"
            element={
              <Card className="mx-auto max-w-xl text-center">
                <h1 className="text-lg font-semibold text-fg">Page not found</h1>
                <Link to="/" className={buttonClasses('primary', 'md', 'mt-4')}>
                  Go to TempLink
                </Link>
              </Card>
            }
          />
        </Routes>
      </main>

      <footer className="pb-8 text-center text-xs text-fg-muted">
        TempLink · files are deleted when their link expires
      </footer>
    </div>
  )
}

export default App
