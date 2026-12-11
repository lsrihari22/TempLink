# TempLink

Share one or more files with a single link that expires - after a time limit, a download limit, or both - optionally
behind a password. Recipients download files one by one or all at once as a zip.

## Layout

| Package    | What                                                                        |
| ---------- | --------------------------------------------------------------------------- |
| `backend/` | Express 5 + Prisma (Postgres) API, local-disk storage, cleanup job          |
| `frontend/`| Vite + React 19 + Tailwind UI                                               |
| `shared/`  | API types shared with the frontend (backend mirrors them; it does not import)|
| `e2e/`     | Playwright browser tests (own backend + frontend on ports 3100/5174)        |

## Quick start

Requires Node 22+, pnpm 10+, Docker (for Postgres).

```bash
pnpm install
docker compose up -d                      # Postgres on :5432
cp backend/.env.example backend/.env      # then edit if needed
pnpm --filter backend prisma:generate
pnpm --filter backend migrate:dev         # applies migrations
pnpm dev                                  # frontend :5173, backend :3000
```

Open http://localhost:5173. In dev, Vite proxies `/api` to the backend, so no CORS/URL setup is needed.

**On your phone (same Wi-Fi):** run `pnpm dev:lan` instead and open the `Network:` address Vite prints
(e.g. `http://192.168.1.20:5173`) on both the PC and the phone – share links and QR codes then use that address.
Windows: the Wi-Fi must be a *Private* network and Node.js allowed through the firewall. Only use this on networks you trust.

Production build: `pnpm build`, then `pnpm --filter backend migrate:deploy && pnpm --filter backend start`.
Set `DOWNLOAD_SIGNING_SECRET` (>= 32 chars) in production, and either serve the built frontend and `/api` from the
same origin or set `VITE_API_URL` (include `/api`) at build time plus `CORS_ORIGINS` on the backend.

## How it works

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
  `maxDownloads`. If the server fails while streaming, the download is given back; if the client disconnects, it stays used.
- **Passwords** are hashed with scrypt. `POST /api/file/:token/unlock {password}` returns a short-lived
  (default 5 min) HMAC-signed ticket bound to that token; the download URL needs `?ticket=`. Unlock attempts are
  rate-limited per client + token. File names/sizes of a locked share are hidden until unlocked (`/info?ticket=` shows them).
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
| `POST /api/upload`                      | see above                                                            |
| `GET /api/file/:token/info[?ticket]`    | files + per-file counts; 404 `NOT_FOUND`; 410 `DELETED` / `EXPIRED` / `LIMIT_REACHED` |
| `POST /api/file/:token/unlock`          | 401 `INVALID_PASSWORD`; returns `{ ticket, ticketExpiresAt, file }`  |
| `GET /api/file/:token/download[?ticket]`| the file (one-file share) or a zip of all files with downloads left; 401 `PASSWORD_REQUIRED` |
| `GET /api/file/:token/files/:fileId/download[?ticket]` | one file of the share; 410 `LIMIT_REACHED` if that file is used up |
| `POST /api/status {tokens}`             | live status + per-file download counts of up to 50 shares (no names) |
| `DELETE /api/file/:token {deleteKey}`   | uploader deletes early; 403 `FORBIDDEN` on a wrong key, 410 if gone  |

Rate limits (per IP, 15 min, in-memory): `/api` 100, upload 10, download 60, unlock 10 per token.
Configurable with `RATE_LIMIT_API`, `RATE_LIMIT_UPLOAD`, `RATE_LIMIT_DOWNLOAD`, `RATE_LIMIT_UNLOCK`.

## Running in production (tried locally)

```bash
pnpm build                                     # backend/dist (plain JS) + frontend/dist (static files)
pnpm --filter backend migrate:deploy           # apply migrations to the production database
NODE_ENV=production DOWNLOAD_SIGNING_SECRET=<64 hex chars> node backend/dist/index.js
```

Serve `frontend/dist` from the same origin with `/api` forwarded to the backend (reverse proxy), or build it with
`VITE_API_URL` and set `CORS_ORIGINS`. To try that locally: `API_PROXY_TARGET=http://localhost:3000 npx vite preview`
in `frontend/`. Without a secret of at least 32 characters the server refuses to start in production; `/healthz`
(alive) and `/readyz` (database reachable) are for the host's health checks.

## Scripts

`pnpm dev | build | test | typecheck | lint | cleanup`. Backend extras: `migrate:dev`, `migrate:deploy`, `studio`.

## Tests

`pnpm e2e` runs the browser end-to-end tests (Playwright, Chromium): upload → share → download, password unlock,
early delete, refresh, non-ASCII names. It starts its own servers against `TEST_DATABASE_URL`, so it never touches
your dev servers or data. First time only: `pnpm --filter e2e exec playwright install chromium`.

`pnpm test` runs every package's tests: backend (below) and frontend (Vitest + React Testing Library in jsdom:
formatters, the `useNow` hook, and the upload, share/delete and download components with the API mocked).

`pnpm test` runs unit tests and, when `TEST_DATABASE_URL` is set (shell or `backend/.env`), integration tests
(`backend/test/api.test.ts`) that drive the real API with supertest against a real Postgres: upload/info/download,
concurrent downloads vs. `maxDownloads`, expiry, password + ticket flow, unlock rate limit, cleanup of rejected uploads,
non-ASCII filenames, and the cleanup job. The test database is **wiped before every test**, so its name must contain
`test`. Create it once with `CREATE DATABASE templink_test;`. CI runs these against a throwaway Postgres service.

## Known limitations / roadmap

- Storage is local disk only (`STORAGE_TYPE=s3` is reserved and fails fast). The adapter interface is ready for S3.
- Rate limiter and cleanup job are per-process: before running several instances use a Redis store and a DB lock
  (e.g. `FOR UPDATE SKIP LOCKED`) for cleanup.
- No virus scanning. The stored MIME type is detected from the file's bytes for binary formats (`file-type`);
  text formats (txt, csv, html…) have no signature, so the browser's claim is kept for them.
- E2E tests run in Chromium only (add Firefox/WebKit projects in `e2e/playwright.config.ts` if needed).
