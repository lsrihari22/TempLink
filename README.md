# TempLink

**Share files with a link that cleans up after itself.** Upload one or more files, get a single link, and choose
when it dies: after a time limit, after a number of downloads, or after the very first one ("burn after reading").
Add a password if you like. No accounts, nothing left behind.

**[Try the live demo](https://templink-srihari.onrender.com)** (free hosting: the first load can take a minute, and files are removed when it sleeps)

[![CI](https://github.com/lsrihari22/TempLink/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/lsrihari22/TempLink/actions/workflows/ci.yml)
&nbsp;TypeScript · React 19 · Express 5 · PostgreSQL · Prisma · Tailwind · 232 automated tests

<p align="center">
  <img src="docs/screenshots/1-upload.png" alt="Home page with the intro and an upload form holding three files, one with a description (dark theme)" width="49%">
  <img src="docs/screenshots/3-download-light.png" alt="Download page with image and PDF previews and per-file download counters (light theme)" width="49%">
</p>

## What it does

| For the sender | For the recipient |
|---|---|
| Drop, paste or pick up to 10 files – they all go behind **one link** | Sees who sent it, what's inside and how long it lasts |
| Expiry (1 hour … 7 days) and a **download limit** per file | **Previews** of images and PDFs before downloading |
| Optional **password**, sender name, and a note per file | Download one file, or **everything as a zip** |
| **Burn after reading**: the first download destroys the link | A clear reason when a link is gone (expired, used up, deleted, burned) |
| Copy, QR code, Email/WhatsApp; **delete early** at any time | Works on phones; dark, light or system theme |
| **My links**: live status, and a pop-up when someone downloads | **Report this link** if it breaks the rules |
| Optional **end-to-end encryption**: files, names, notes and previews are locked in the browser | The key travels in the link after `#`, so only people with the link can open the files |

<p align="center">
  <img src="docs/screenshots/2-share.png" alt="Share panel with the link, Copy button, QR code and live status badges" width="49%">
  <img src="docs/screenshots/5-burn.png" alt="Burn after reading warning on the download page" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/4-password.png" alt="Password-protected link asking for the password" width="49%">
  <img src="docs/screenshots/6-my-links.png" alt="My links list with live statuses and the How it works section" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/7-phone.png" alt="Download page on a phone" width="260">
</p>

## Engineering highlights

The interesting problems, and how they're solved:

- **Download limits that hold under concurrency.** Two people clicking at the same moment must not both get the last
  download. Counting is one conditional SQL `UPDATE … WHERE downloadCount < maxDownloads RETURNING id`, so the database
  decides atomically – tested with 10 simultaneous requests against a limit of 3 (exactly 3 win).
  [`fileService.consumeFiles`](backend/src/services/fileService.ts)
- **Fair counting.** If the *server* fails mid-stream, the download is given back; if the *client* disconnects, it stays
  used. Clean-up runs on the response's `close` event, not `finish` – a CI-only flaky test revealed that `finish`
  never fires when the client hangs up first. [`routes/download.ts`](backend/src/routes/download.ts)
- **Passwords without sessions.** scrypt-hashed passwords; unlocking returns a short-lived HMAC-signed ticket bound to
  that one link, so downloads stay plain URLs. Guessing is rate-limited per link. File names stay hidden until unlocked.
  [`utils/ticket.ts`](backend/src/utils/ticket.ts) · [`utils/password.ts`](backend/src/utils/password.ts)
- **Previews that can't leak the file.** The *uploader's browser* draws a small JPEG (canvas for images, pdf.js for a
  PDF's first page, loaded only when needed). The server never parses images or PDFs, re-checks every preview's magic
  bytes and size, and serves it with the same rules as the file. Showing the real file would let anyone bypass the
  download limit. [`utils/thumbnail.ts`](frontend/src/utils/thumbnail.ts)
- **End-to-end encryption (optional).** With the box ticked, the sender's browser encrypts every file, preview and the
  list of names/notes with AES-GCM (Web Crypto) before uploading. The key is put in the link after `#`, which browsers
  never send to a server, so the server only stores `file-N.bin` blobs it cannot read. The download page decrypts in the
  browser; "download all" unzips the server's zip, decrypts each file and rebuilds the zip with the real names (`fflate`).
  [`utils/e2ee.ts`](frontend/src/utils/e2ee.ts)
- **Don't trust the upload.** File types are detected from the bytes (a renamed `.exe` can't pose as a PDF), names are
  sanitised (no path tricks, unique inside zips), and every rejection deletes what was already written to disk.
  A server-wide storage cap stops anyone filling the disk.
- **No accounts, still private.** The uploader gets a secret delete key (only its SHA-256 is stored) kept in their
  browser; "My links" polls one batched status endpoint that never returns file names.
- **Built to be run.** Single config module with production checks (refuses to start without a signing secret),
  health/readiness endpoints, graceful shutdown, security headers, rate limits, and a cleanup job that never deletes
  a file mid-download.

## Quality

| | |
|---|---|
| **Backend** | 99 tests – unit + integration (supertest against a real PostgreSQL) |
| **Frontend** | 152 tests – Vitest + Testing Library (components, hooks, utils) |
| **Browser** | 33 Playwright tests – full flows + an **axe accessibility scan** (WCAG 2.1 AA) of every page in both themes |
| **CI** | GitHub Actions: typecheck, lint, all tests (browser tests included), build, and a Docker job that starts the whole stack, uploads/downloads a file, and checks the HTTPS setup – on every pull request and push to `master` |

## Tech stack

pnpm monorepo · **Frontend** React 19, Vite, Tailwind CSS, lucide icons, pdf.js · **Backend** Node 22, Express 5,
Prisma 6, PostgreSQL, multer, archiver, helmet, express-rate-limit · **Tests** node:test, supertest, Vitest,
Testing Library, Playwright, axe-core · **Run** Docker Compose, nginx, Caddy (HTTPS)

| Package    | What                                                                        |
| ---------- | --------------------------------------------------------------------------- |
| `backend/` | Express API, Prisma (PostgreSQL), local-disk storage, cleanup job           |
| `frontend/`| React UI                                                                    |
| `shared/`  | API types shared by frontend and backend                                    |
| `e2e/`     | Playwright browser tests (own backend + frontend on ports 3100/5174)        |

## Run it with Docker

The quickest way: only [Docker](https://www.docker.com/) is needed (no Node, pnpm or PostgreSQL).

```bash
cp .env.example .env      # then set DOWNLOAD_SIGNING_SECRET (64 hex chars; the file shows how to make one)
docker compose up -d --build
```

Open http://localhost:8080. Three containers start: **postgres** (database, not reachable from outside),
**backend** (applies migrations, then starts the API as a non-root user) and **web** (nginx serving the built
frontend and forwarding `/api` to the backend, so everything is one origin). Uploads and the database live in
Docker volumes, so they survive restarts. `docker compose down` stops it; `docker compose down -v` also deletes
all data. Port, public address and storage cap are set in `.env`. Port 8080 is only reachable from this computer
(set `APP_BIND=0.0.0.0` to open it to your network).

## Run it locally

Requires Node 22+, pnpm 10+ and PostgreSQL. For a throwaway database in Docker:
`docker run -d --name templink-pg -e POSTGRES_USER=templink -e POSTGRES_PASSWORD=templink -e POSTGRES_DB=templink -p 5432:5432 postgres:16-alpine`.

```bash
pnpm install
cp backend/.env.example backend/.env      # set DATABASE_URL (and TEST_DATABASE_URL for tests)
pnpm --filter backend prisma:generate
pnpm --filter backend migrate:deploy      # create the tables
pnpm dev                                  # frontend :5173, backend :3000
```

Open http://localhost:5173. In dev, Vite proxies `/api` to the backend, so no CORS/URL setup is needed.

**On your phone (same Wi-Fi):** run `pnpm dev:lan` instead and open the `Network:` address Vite prints
(e.g. `http://192.168.1.20:5173`) on both the PC and the phone – share links and QR codes then use that address.
Windows: the Wi-Fi must be a *Private* network and Node.js allowed through the firewall. Only use this on networks you trust.

## How it works (details)

- **Upload** (`POST /api/upload`, multipart: `files` (repeatable, up to `MAX_FILES`), `expiresAt?` or `expiresInHours?`,
  `maxDownloads?`, `password?`) streams to `<storage>/_tmp`, is validated, then atomically moved to
  `<storage>/YYYY/MM/DD/<token>_<n>.<ext>`. All files form one **share** (one link); limits: `MAX_FILE_SIZE_MB` per file,
  `MAX_TOTAL_SIZE_MB` together. Invalid options or files delete every uploaded file again. (The old single `file` field still works.)
- **Storage cap**: everything stored on the server together may not exceed `MAX_STORAGE_MB` (default 5120 = 5 GB;
  `0` = no limit). An upload that would pass it gets `507 STORAGE_FULL` ("try again later"). Space comes back as
  files are used up, deleted, or expired and swept by the cleanup job.
- **Limits** are enforced server-side and published at `GET /api/config`; the UI reads them from there.
  Expiry can be at most `MAX_EXPIRY_HOURS` (default 7 days).
- **Download counting** is per file: `maxDownloads` applies to each file, and "download all" (a zip streamed with
  `archiver`) counts once for every file it contains, skipping files that are used up. The share ends when every file is
  used up. Counting is a single conditional SQL `UPDATE`, so concurrent requests can never exceed
  `maxDownloads`. `HEAD` requests never count, and link-preview bots of chat apps and search engines get a 403 from the
  download URLs, so most chat apps can't use up a direct link pasted into them. Unknown bots and email scanners
  that pose as browsers still can; the share link is always safe. If the server fails while streaming, the download is given back; if the client disconnects, it stays used.
- **Passwords** are hashed with scrypt. `POST /api/file/:token/unlock {password}` returns a short-lived
  (default 5 min) HMAC-signed ticket bound to that token; the download URL needs `?ticket=`. Unlock attempts are
  rate-limited per client + token (IPv6 clients count per /56 network). File names/sizes of a locked share are hidden until unlocked (`/info?ticket=` shows them).
- **Burn after reading** (`burnAfterReading=true`): forces one download; right after it every file is deleted and the
  link answers 410 `BURNED`. With several files only "download all" is allowed, so one click can't destroy files unseen.
- **Previews**: the uploader's browser sends small JPEGs in the multipart field `thumbnails` (file name = index of its
  file, e.g. `1.jpg`); the server checks index, size (≤ 256 KB) and magic bytes. Served without counting a download,
  with the same rules as the file. Burn links get none.
- **Sender name and descriptions**: `senderName` (≤ 60 chars) and `fileDescriptions` (JSON array, ≤ 300 chars each),
  cleaned server-side; descriptions are hidden on locked links until unlocked.
- **End-to-end encryption** (`encrypted=true` + `encryptedManifest`): files and previews arrive already encrypted
  (each is a 12-byte IV followed by AES-GCM ciphertext); the sender name and descriptions travel only inside
  `encryptedManifest`, so sending them as plain fields too is a 400. The server stores the files as `file-N.bin`
  (`application/octet-stream`) and returns the manifest from `/info` (only after unlocking on password links).
  Encryption needs a secure context (HTTPS or `localhost`); the checkbox is disabled elsewhere.
- **Reports and takedown**: every download page (also a locked one) has **Report this link** (a reason plus optional
  details, rate-limited). `/admin` lists links with open reports; it is turned on by `ADMIN_TOKEN` (at least 32
  characters, compared in constant time) and the key is kept only in that browser tab. **Remove link** deletes the
  files at once (if one can't be deleted, the page says so and the report stays open for another try) and the link answers 410 `REMOVED` ("removed because it was reported for breaking the rules");
  **Dismiss** closes the reports. Reports outlive their link: the link code, reason, details and outcome are kept for
  `REPORT_RETENTION_DAYS` (default 90) as a record, and an open report stays on the admin page even when its link has already ended, and a link removed without a report gets a record too (table `reports`). `/terms` explains the rules and what is stored; the footer links to it.
- **Early delete**: the upload response includes a secret `deleteKey` (only its SHA-256 is stored). The UI keeps it in
  the uploader's browser and offers a "Delete this file now" button.
- **File type** is detected from the file's first bytes (magic numbers) after upload, so a renamed `.exe` can't pose
  as a PDF. `ALLOWED_MIME` / `ALLOWED_EXTS` are checked against the claimed type early and the detected type after.
- **My links**: the UI keeps every upload in the browser (localStorage, no account) and polls `POST /api/status` every
  15 s while the tab is visible, so statuses update live and a pop-up announces each new download. 410 answers name the
  real reason a share ended: `LIMIT_REACHED` (used up), `EXPIRED`, or `DELETED` (by the uploader).
- **Cleanup job** (every `CLEANUP_INTERVAL_MS`) removes expired/used-up blobs, marks rows deleted, purges old rows
  (unless `CLEANUP_SOFT_DELETE_ONLY`), and sweeps abandoned uploads in `_tmp`. It skips files that started
  downloading within the grace window. Run manually with `pnpm cleanup`.

## API

Success: `{ "data": ... }`. Error: `{ "error": { "code", "message" } }`.

| Endpoint                                | Notes                                                                |
| --------------------------------------- | -------------------------------------------------------------------- |
| `GET /healthz`, `GET /readyz`           | liveness / readiness (DB ping, 503 while draining)                   |
| `GET /api/config`                       | public limits                                                        |
| `POST /api/upload`                      | see above; 400 invalid options/files, 507 `STORAGE_FULL`             |
| `GET /api/file/:token/info[?ticket]`    | files + per-file counts; 404 `NOT_FOUND`; 410 `DELETED` / `EXPIRED` / `LIMIT_REACHED` / `BURNED` |
| `GET /api/file/:token/thumbnails/:fileId[?ticket]` | preview picture; no download counted; 404 if none or the file is used up |
| `POST /api/file/:token/unlock`          | 401 `INVALID_PASSWORD`; returns `{ ticket, ticketExpiresAt, file }`  |
| `GET /api/file/:token/download[?ticket]`| the file (one-file share) or a zip of all files with downloads left; 401 `PASSWORD_REQUIRED` |
| `GET /api/file/:token/files/:fileId/download[?ticket]` | one file of the share; 410 `LIMIT_REACHED` if that file is used up; both download URLs answer 403 to link-preview bots |
| `POST /api/status {tokens}`             | live status + per-file download counts of up to 50 shares (no names) |
| `DELETE /api/file/:token {deleteKey}`   | uploader deletes early; 403 `FORBIDDEN` on a wrong key, 410 if gone  |
| `POST /api/file/:token/report {reason, details?}` | reason: `illegal`, `malware`, `copyright`, `privacy`, `other`; details ≤ 500 chars; live links only |
| `GET /api/admin/reports`                | admin (`Authorization: Bearer <ADMIN_TOKEN>`): links with open reports; names hidden for encrypted links |
| `POST /api/admin/shares/:token/remove`  | admin: delete the files, link answers 410 `REMOVED`, its reports are closed |
| `POST /api/admin/shares/:token/dismiss` | admin: close the link's reports, link keeps working |

Rate limits (per IP, 15 min, in-memory): `/api` 100 (without `/api/status`), status 600, upload 10, download 60, unlock 10 per token, report 5.
Configurable with `RATE_LIMIT_API`, `RATE_LIMIT_STATUS`, `RATE_LIMIT_UPLOAD`, `RATE_LIMIT_DOWNLOAD`, `RATE_LIMIT_UNLOCK`, `RATE_LIMIT_REPORT`.

## Running in production (tried locally)

The Docker setup above is the production setup: `NODE_ENV=production`, migrations on start, health checks on
every container. `docker-compose.prod.yml` adds **Caddy** in front for HTTPS, which end-to-end encryption needs:

1. A Linux server with Docker, ports 80 and 443 open, and a domain whose DNS `A` record points to the server.
2. `git clone` the repo, `cp .env.example .env`, set `DOWNLOAD_SIGNING_SECRET`, `DOMAIN` (e.g. `templink.example.com`)
   a strong `POSTGRES_PASSWORD` and an `ADMIN_TOKEN` (for `/admin`); lower `MAX_STORAGE_MB` to fit the disk.
3. `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`

Caddy gets and renews a free Let's Encrypt certificate by itself, redirects HTTP to HTTPS, compresses text and
sends HSTS. `PUBLIC_BASE_URL` becomes `https://<DOMAIN>` and the backend trusts exactly the two proxies in front of
it (Caddy, nginx) for client IPs, so a forged `X-Forwarded-For` can't dodge the rate limits. Port 8080 stays
bound to the server itself. Try it on your own computer with `DOMAIN=localhost` (Caddy then uses a local
certificate your browser will warn about).

Without Docker:

```bash
pnpm build                                     # backend/dist (plain JS) + frontend/dist (static files)
pnpm --filter backend migrate:deploy           # apply migrations to the production database
NODE_ENV=production DOWNLOAD_SIGNING_SECRET=<64 hex chars> node backend/dist/index.js
```

nginx also sends the security headers in `docker/security-headers.conf` (Content-Security-Policy, no framing); with another
web server, send the same ones (with `VITE_API_URL`, add the API address to `connect-src` and `img-src`). Serve `frontend/dist` from the same origin with `/api` forwarded to the backend (reverse proxy), or build it with
`VITE_API_URL` and set `CORS_ORIGINS`. To try that locally: `API_PROXY_TARGET=http://localhost:3000 npx vite preview`
in `frontend/`. Without a secret of at least 32 characters the server refuses to start in production; `/healthz`
(alive) and `/readyz` (database reachable) are for the host's health checks.

## Scripts

`pnpm dev | dev:lan | build | test | e2e | typecheck | lint | cleanup`. Backend extras: `migrate:dev`, `migrate:deploy`, `studio`.

## Tests

`pnpm test` runs every package's tests. Backend: unit tests, plus integration tests (`backend/test/api.test.ts`) when
`TEST_DATABASE_URL` is set (shell or `backend/.env`) – they drive the real API with supertest against a real Postgres.
The test database is **wiped before every test**, so its name must contain `test`
(`CREATE DATABASE templink_test;`). Frontend: Vitest + React Testing Library in jsdom with the API mocked.

`pnpm e2e` runs the Playwright browser tests (Chromium), including the accessibility scan. It starts its own servers
against `TEST_DATABASE_URL`, so it never touches your dev servers or data.
First time only: `pnpm --filter e2e exec playwright install chromium`.

`pnpm --filter e2e e2e:docker` opens the running Docker site (`docker compose up -d`, http://localhost:8080, or
`DOCKER_SITE_URL`) in a browser and fails if the Content-Security-Policy blocks something its pages use. It uploads three small
test shares to that site, so don't run it against one with real users, and the upload limit allows three runs per 15 minutes.

## Known limitations / roadmap

- Storage is local disk only (`STORAGE_TYPE=s3` is reserved and fails fast). The adapter interface is ready for S3.
- Rate limiter and cleanup job are per-process: before running several instances use a Redis store and a DB lock
  (e.g. `FOR UPDATE SKIP LOCKED`) for cleanup.
- No virus scanning. The stored MIME type is detected from the file's bytes for binary formats (`file-type`);
  text formats (txt, csv, html…) have no signature, so the browser's claim is kept for them.
- Encrypted uploads can't have their file type checked by the server (it only sees ciphertext), and they are
  decrypted in the browser's memory, which is fine up to the size limits.
- E2E tests run in Chromium only (add Firefox/WebKit projects in `e2e/playwright.config.ts` if needed).
