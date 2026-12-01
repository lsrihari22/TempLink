# TempLink

Share a file with a link that expires - after a time limit, a download limit, or both - optionally behind a password.

## Layout

| Package    | What                                                                        |
| ---------- | --------------------------------------------------------------------------- |
| `backend/` | Express 5 + Prisma (Postgres) API, local-disk storage, cleanup job          |
| `frontend/`| Vite + React 19 + Tailwind UI                                               |
| `shared/`  | API types shared with the frontend (backend mirrors them; it does not import)|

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

Production build: `pnpm build`, then `pnpm --filter backend migrate:deploy && pnpm --filter backend start`.
Set `DOWNLOAD_SIGNING_SECRET` (>= 32 chars) in production, and either serve the built frontend and `/api` from the
same origin or set `VITE_API_URL` (include `/api`) at build time plus `CORS_ORIGINS` on the backend.

## How it works

- **Upload** (`POST /api/upload`, multipart: `file`, `expiresAt?`, `maxDownloads?`, `password?`) streams to
  `<storage>/_tmp`, is validated, then atomically moved to `<storage>/YYYY/MM/DD/<token>.<ext>`.
  Invalid options delete the uploaded file again.
- **Limits** are enforced server-side and published at `GET /api/config`; the UI reads them from there.
  Expiry can be at most `MAX_EXPIRY_HOURS` (default 7 days).
- **Download counting** is a single conditional SQL `UPDATE`, so concurrent requests can never exceed
  `maxDownloads`. If the server fails while streaming, the download is given back; if the client disconnects, it stays used.
- **Passwords** are hashed with scrypt. `POST /api/file/:token/unlock {password}` returns a short-lived
  (default 5 min) HMAC-signed ticket bound to that token; the download URL needs `?ticket=`. Unlock attempts are
  rate-limited per client + token. Name/size of a locked file are hidden until unlocked.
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
| `GET /api/file/:token/info`             | 404 `NOT_FOUND`; 410 `DELETED` / `EXPIRED` / `LIMIT_REACHED`         |
| `POST /api/file/:token/unlock`          | 401 `INVALID_PASSWORD`; returns `{ ticket, ticketExpiresAt, file }`  |
| `GET /api/file/:token/download[?ticket]`| 401 `PASSWORD_REQUIRED` when protected; streams the file             |

Rate limits (per IP, 15 min, in-memory): `/api` 100, upload 10, download 60, unlock 10 per token.

## Scripts

`pnpm dev | build | test | typecheck | lint | cleanup`. Backend extras: `migrate:dev`, `migrate:deploy`, `studio`.

## Known limitations / roadmap

- Storage is local disk only (`STORAGE_TYPE=s3` is reserved and fails fast). The adapter interface is ready for S3.
- Rate limiter and cleanup job are per-process: before running several instances use a Redis store and a DB lock
  (e.g. `FOR UPDATE SKIP LOCKED`) for cleanup.
- No virus scanning; MIME type is client-supplied.
- No end-to-end tests yet (unit tests cover password, ticket, validation, storage).
