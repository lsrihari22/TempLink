import { useEffect, useRef, useState } from 'react'
import { Routes, Route, Link, useLocation, useNavigationType } from 'react-router-dom'
import { CircleCheck, ShieldCheck } from 'lucide-react'
import Hero from './components/Hero'
import FileUpload from './components/FileUpload'
import FileDownload from './components/FileDownload'
import LinkManager from './components/LinkManager'
import MyLinks from './components/MyLinks'
import HowItWorks from './components/HowItWorks'
import Admin from './components/Admin'
import Terms from './components/Terms'
import Logo from './components/Logo'
import ThemeToggle from './components/ThemeToggle'
import Card from './components/ui/Card'
import { buttonClasses } from './components/ui/styles'
import { useShareStatuses, type DownloadEvent } from './hooks/useShareStatuses'
import { useToast } from './hooks/useToast'
import { loadHistoryState, saveHistoryState, MAX_HISTORY } from './utils/uploadHistory'
import { shareTitle } from './utils/share'
import { pageTitle } from './utils/pageTitle'
import type { UploadData } from '@templink/shared/types'

const App = () => {
  const toast = useToast()
  const [initial] = useState(loadHistoryState)
  // Every upload from this browser, newest first ("My links"); persisted in localStorage.
  const [history, setHistory] = useState<UploadData[]>(initial.history)
  // The upload shown in the big share panel (the others are listed under "My links").
  const [currentToken, setCurrentToken] = useState<string | null>(initial.currentToken)
  // File objects can't go into localStorage; they only live until a refresh (for the previews).
  const [lastFiles, setLastFiles] = useState<File[]>([])
  // Token of an upload made in this visit: its share panel scrolls into view once.
  const [freshToken, setFreshToken] = useState<string | null>(null)
  const [deletedName, setDeletedName] = useState<string | null>(null)
  const location = useLocation()
  const navigationType = useNavigationType()
  const prevPath = useRef(location.pathname)

  // Coming back to "/" from a download page starts fresh (the last upload moves to "My links").
  useEffect(() => {
    if (location.pathname === '/' && prevPath.current !== '/') {
      setCurrentToken(null)
      setLastFiles([])
      setDeletedName(null)
    }
    if (location.pathname !== prevPath.current && navigationType !== 'POP') window.scrollTo(0, 0)
    prevPath.current = location.pathname
  }, [location.pathname, navigationType])

  useEffect(() => {
    document.title = pageTitle(location.pathname)
  }, [location.pathname])

  useEffect(() => saveHistoryState({ history, currentToken }), [history, currentToken])

  // Live status of every link + a pop-up whenever someone downloads one of your files.
  const historyRef = useRef(history)
  useEffect(() => {
    historyRef.current = history
  })
  // Burned links already announced (a burned zip of 3 files would otherwise pop 3 alerts).
  const announcedBurns = useRef(new Set<string>())
  const { statuses, refresh } = useShareStatuses(
    history.map((h) => h.token),
    {
      onDownload: ({ token, fileId, count, share }: DownloadEvent) => {
        const entry = historyRef.current.find((h) => h.token === token)
        if (share.status === 'burned') {
          if (announcedBurns.current.has(token)) return
          announcedBurns.current.add(token)
          toast({
            tone: 'info',
            title: `${entry ? shareTitle(entry.files) : 'A link'} was downloaded and burned`,
            description: 'The files are gone from TempLink.',
          })
          return
        }
        const name = entry?.files.find((f) => f.id === fileId)?.originalName ?? 'One of your files'
        toast({
          tone: 'info',
          title: `${name} was just downloaded`,
          description: share.maxDownloads ? `${count} of ${share.maxDownloads} downloads used` : undefined,
        })
      },
    },
  )

  const current = history.find((h) => h.token === currentToken) ?? null
  const others = history.filter((h) => h.token !== currentToken)

  function handleUploaded(data: UploadData, files: File[]) {
    setDeletedName(null)
    setHistory((h) => [data, ...h.filter((x) => x.token !== data.token)].slice(0, MAX_HISTORY))
    setCurrentToken(data.token)
    setLastFiles(files)
    setFreshToken(data.token)
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between px-4 pb-6 pt-8 sm:px-6">
        <Link
          to="/"
          aria-label="TempLink home"
          className="rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-600"
        >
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
                <Hero />
                <FileUpload onSuccess={handleUploaded} />
                {deletedName && (
                  <p
                    className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30"
                    role="status"
                  >
                    <CircleCheck className="h-4 w-4 shrink-0" aria-hidden="true" />“{deletedName}” was deleted. Its link no
                    longer works.
                  </p>
                )}
                {current && (
                  // key: a new upload gets a fresh panel (resets QR/delete state, scrolls once).
                  <LinkManager
                    key={current.token}
                    upload={current}
                    files={current.token === freshToken ? lastFiles : []}
                    scrollIntoViewOnMount={current.token === freshToken}
                    status={statuses[current.token]}
                    onDeleted={(title) => {
                      setCurrentToken(null)
                      setLastFiles([])
                      setDeletedName(title)
                      refresh()
                    }}
                  />
                )}
                <MyLinks
                  entries={others}
                  statuses={statuses}
                  onRemove={(token) => setHistory((h) => h.filter((x) => x.token !== token))}
                  onClearEnded={(tokens) => setHistory((h) => h.filter((x) => !tokens.includes(x.token)))}
                  onDeleted={(_token, title) => {
                    toast({ title: `“${title}” was deleted`, description: 'Its link no longer works.' })
                    refresh()
                  }}
                />
                <HowItWorks />
              </div>
            }
          />
          <Route path="/admin" element={<Admin />} />
          <Route path="/terms" element={<Terms />} />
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

      <footer className="px-4 pb-8 text-center text-xs text-fg-muted">
        TempLink · files are removed from our server when their link expires ·{' '}
        <Link to="/terms" className="underline-offset-2 hover:text-fg-soft hover:underline">
          Terms &amp; privacy
        </Link>
      </footer>
    </div>
  )
}

export default App
