import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ScrollText } from 'lucide-react'
import Card from './ui/Card'
import { buttonClasses } from './ui/styles'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-fg">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-fg-soft">{children}</div>
    </section>
  )
}

export default function Terms() {
  return (
    <Card accent className="space-y-6">
      <div className="flex items-start gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-line dark:bg-brand-500/10 dark:text-brand-400">
          <ScrollText className="h-6 w-6" aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Terms &amp; privacy</h1>
          <p className="mt-1 text-sm text-fg-muted">The short version: share only what you are allowed to share. Links end on their own.</p>
        </div>
      </div>

      <Section title="What you may not share">
        <ul className="list-disc space-y-1 pl-5">
          <li>Anything illegal, including child sexual abuse material and content that promotes terrorism or violence.</li>
          <li>Malware, phishing pages, scams or anything meant to harm the person who opens it.</li>
          <li>Material that infringes someone else&apos;s copyright or other rights.</li>
          <li>Other people&apos;s private information, photos or documents without their consent.</li>
        </ul>
        <p>
          Links that break these rules are removed and their files deleted, without notice. Anyone who opens a link can report it
          with the <strong className="font-semibold text-fg">Report this link</strong> button on its download page.
        </p>
      </Section>

      <Section title="What TempLink stores, and for how long">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Your files, small preview pictures of images and PDFs, file names and sizes, the optional sender name and notes, until the link expires, its downloads are used up,
            you delete it, or it is removed. Files are then deleted, and their names, notes and other details within about a day.
          </li>
          <li>Passwords only as a one-way hash; your delete key only as a one-way hash.</li>
          <li>
            With end-to-end encryption, files, names, notes and previews are encrypted in your browser. TempLink only stores data it
            cannot read; the key stays in the link.
          </li>
          <li>
            Reports: the link code, the reason, the details the reporter typed and what was decided, for about 90 days. The same goes
            for a record of links removed by TempLink.
          </li>
          <li>
            Server logs with IP addresses, browser types and the addresses requested (including link codes), used to keep the service
            running and to stop abuse. They have no fixed deletion date.
          </li>
        </ul>
      </Section>

      <Section title="What stays in your browser">
        <p>
          There are no accounts, no cookies and no tracking. &ldquo;My links&rdquo;, your theme choice and the name you last shared under are saved in your own browser
          (local storage), not in an account; to show live statuses, My links only sends the link codes to TempLink. Clearing your
          browser data removes them.
        </p>
      </Section>

      <Section title="No guarantees">
        <p>
          TempLink is provided as it is, free of charge. Files can disappear before their expiry (for example if a link is removed or the
          server has a problem), so always keep your own copy. Do not use TempLink as the only place you store anything important.
        </p>
      </Section>

      <div className="border-t border-line pt-5 text-center">
        <Link to="/" className={buttonClasses('ghost', 'sm')}>
          Back to TempLink
        </Link>
      </div>
    </Card>
  )
}
