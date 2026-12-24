# Changes in this revision

## Fixed
- **Production start**: backend is ESM; relative imports now carry `.js` extensions and tsconfig uses `NodeNext`, so `node dist/index.js` works (it could not before). Build uses `tsconfig.build.json`.
- **Frontend build**: removed unused variables that failed `noUnusedLocals`; added the missing ESLint config and a `typecheck` script.
- **Orphaned uploads**: invalid `expiresAt`/`maxDownloads` (or a DB failure) now delete the uploaded file; abandoned uploads live in `_tmp` and are swept.
- **Unbounded expiry**: `MAX_EXPIRY_HOURS` (default 168) enforced server-side and in the UI.
- **Config drift**: one `env.ts` for everything (cleanup settings were read in two places with different defaults); `STORAGE_LOCAL_DIR` and the multer path are no longer hardcoded; `.env` is loaded automatically. Limits are served from `GET /api/config`; the conflicting `shared/config/limits.ts` was removed.
- **Download robustness**: blob existence is checked before spending a download; server-side stream errors refund the download and no longer try to send JSON after headers; non-ASCII filenames use RFC 5987; unawaited promises are handled.
- **Cleanup**: no more infinite loop when a whole batch fails; grace period protects in-flight downloads; purge uses a new `deletedAt` column instead of `expiresAt`.
- **Info status**: used-up files now report `LIMIT_REACHED` (410) instead of "active with 0 remaining".
- Invalid JSON bodies return 400, readiness failures 503; `unhandledRejection` logs instead of killing the server.
- Frontend: retry works, cancel is clean, duplicate error maps merged, template CSS/title removed.

## Added
- Password protection (scrypt + signed unlock ticket), UI for upload and download.
- `docker-compose.yml` (Postgres), `.env.example` files, CI workflow, backend unit tests (`pnpm test`), `pnpm cleanup` script, Vite dev proxy.

## Removed
- Stray file `-`, empty stubs, `backend/src/database/schema.prisma` (invalid duplicate), Vite template CSS, redundant `token` index.

## Cleanup (follow-up)
- Removed unused dependencies: `zustand`, `@tanstack/react-query` (frontend), `body-parser` (backend).
- Replaced the Vite template icons with a TempLink favicon (`frontend/public/favicon.svg`).
- Backend now has ESLint (`pnpm lint` covers both packages) and CI runs lint; all `any` types in the backend replaced with typed helpers (`isPrismaError`, `isNotFound`, typed error handler).

## Integration tests (follow-up)
- `backend/test/api.test.ts`: 14 supertest tests against a real Postgres test database (`TEST_DATABASE_URL`); skipped locally without it, required in CI (Postgres service added to the workflow).
- **Bug found and fixed by the tests:** non-ASCII filenames were garbled (`résumé.txt` → `rÃ©sumÃ©.txt`) because multer 2 decodes them as latin1; they are now re-decoded as UTF-8 (`fixFilenameEncoding`).
- Rate limits are configurable (`RATE_LIMIT_*`); SQL query logging can be turned off (`DB_LOG_QUERIES`).

## Early delete (follow-up)
- Upload returns a secret `deleteKey`; `DELETE /api/file/:token {deleteKey}` removes the file early (403 `FORBIDDEN` on a wrong key). Only a SHA-256 hash is stored (new column `deleteKeyHash`, migration `add_delete_key`).
- UI: "Delete this file now" with a confirm step under the share links.

## UX: countdown + QR code (follow-up)
- Live "time left" countdowns on the share panel and download page (`useNow` hook, `formatTimeLeft`); the download page re-checks the server when the countdown hits zero, and shows how long an unlock ticket stays valid.
- QR code for the share link (`qrcode`, generated in the browser), with a hint that `localhost` links only work on the same computer.

## Real file-type detection (follow-up)
- After upload, the first bytes are inspected with `file-type`; recognised formats are stored/served with the detected MIME type instead of the browser's claim (an `.exe` labelled `application/pdf` is stored as `application/x-msdownload`). Text formats keep the claimed type.
- `ALLOWED_MIME` / `ALLOWED_EXTS` re-checked against the detected type (`resolveFileType` middleware, shared `isAllowedType`).

## Frontend tests + line endings (follow-up)
- Vitest + React Testing Library (jsdom): 38 tests for formatters, error messages, `useNow`, `FileUpload`, `LinkManager` (delete flow) and `FileDownload` (password flow). `pnpm test` now runs frontend and backend.
- `.gitattributes`: LF line endings for all text files regardless of `core.autocrlf`.

## Browser end-to-end tests (follow-up)
- New `e2e/` package with Playwright: 5 tests in real Chromium (upload/share/download + limit, password, early delete, refresh, non-ASCII names). Starts its own backend/frontend on 3100/5174 against the test DB; `API_PROXY_TARGET` makes the Vite proxy target configurable. CI installs Chromium, runs `pnpm e2e`, and uploads the report on failure.

## UI redesign (follow-up)
- New look: logo + wordmark, brand colour theme (Tailwind `brand`/`accent`), shared `Button`/`Card`/input styles, lucide icons, card layout, footer.
- Picked files show a preview tile (real thumbnail for images, typed icon otherwise), also in the share panel after upload.
- Max downloads and expiry are prefilled with the server defaults; expiry is a row of preset chips + Custom. Presets send `expiresInHours` (new API field, computed with the server clock).
- The share panel scrolls into view after an upload; the QR code is behind a Show QR button and scrolls into view once rendered (respects reduced-motion).
- Download page: file heading, stat tiles (size / expires in / downloads left), full-width download button; clearer error and password screens.

## Dark mode (follow-up)
- Dark theme is the default; a Light/Dark toggle in the header switches it and is remembered (localStorage `templink:theme`).
- Neutral colours are theme tokens (CSS variables: `bg-surface`, `text-fg`, `ring-line`, …) so components switch automatically; coloured tints have `dark:` variants. The QR code keeps a white background for scanning.
- An inline script in index.html applies the theme before the app loads (no white flash).

## Multiple files per link (follow-up)
- Data model: `files` table → `shares` (one link) + new `share_files` (one row per file, own download counter). Hand-written migration `multi_file_shares` keeps existing links (copies each file into `share_files`).
- Upload accepts up to `MAX_FILES` files (field `files`), `MAX_TOTAL_SIZE_MB` together; per-file type detection; all-or-nothing cleanup.
- `maxDownloads` counts per file. New `GET /api/file/:token/files/:fileId/download`; `/download` streams a zip (archiver) of every file with downloads left. Share retired when all files are used up.
- `/info?ticket=` shows a locked share's files to whoever unlocked it. Cleanup job works per share and deletes all its blobs.
- UI: pick/drop several files (add in steps, duplicates skipped, per-file + total limits), share panel lists files, download page with "Download all (.zip)" and a button per file. Accessibility fix: explicit `aria-label`s on per-file download and copy buttons.

## My links, live alerts, polish (follow-up)
- "My links": every upload from this browser with live status (Active · time left / Used up / Expired / Deleted), downloads, copy/open/delete, remove/clear ended. New `POST /api/status` (up to 50 tokens, counts only) polled every 15 s while the tab is visible.
- Live pop-ups (toasts) when one of your files is downloaded; "Link copied" pop-ups.
- Share panel: live download count, notice when the link has ended, "Send via" (system share sheet, or Email/WhatsApp).
- "How it works" section; drop files anywhere on the page (overlay) or paste them with Ctrl+V; entrance/pop animations (respect reduced motion).
- Status reports the real reason a share ended (used up / expired / deleted) instead of always "deleted".
- Fix found by the browser tests: react-dropzone cancelled drops outside its zone, so page-wide drop did nothing.

## Rename before upload, downloads-left meter (follow-up)
- Upload form: rename any picked file (pencil; extension kept; forbidden characters refused); the file is sent under the new name. Server also sanitizes every client-chosen name (no folders, no control characters, max 255).
- Download page: "N of M downloads left" meter (dots; amber for the last download) right beside each download button.
- Malformed multipart uploads now answer 400 instead of 500. Image previews fall back to the type icon if the browser cannot display the image.

## Softer light theme (follow-up)
- Light mode: blue-grey page instead of near-white, blue + warm glows at the top, soft tinted card shadow (`shadow-card` from a theme variable), tinted drop zone, brand-gradient accent strip on each page's main card. Dark mode unchanged apart from the accent strip.

## Phone access on the same Wi-Fi (follow-up)
- `pnpm dev:lan` serves the app on the local network (Vite `--host`); normal `pnpm dev` stays local-only.
- Copy buttons work on plain-http network addresses too (fallback when the Clipboard API is unavailable on non-secure pages).

## Sender name + adaptive download row (follow-up)
- Optional "Your name" on upload (max 60, cleaned server-side, remembered in the browser); download page says "Sri shared a file with you" (also on the locked password page). New column `senderName` (migration `add_sender_name`).
- Downloads-left meter and Download button share a row when they fit and wrap into two full-width rows otherwise (e.g. 10 downloads); the button label never wraps.

## Per-file descriptions (follow-up)
- Optional description per file on upload ("+ Add description", max 300 characters, line breaks allowed). Sent as `fileDescriptions` (JSON array in file order), cleaned server-side, stored in `share_files.description` (migration `add_file_description`).
- Download page shows it as a quote for a single file, or under each file name for several; hidden on password-protected links until unlocked. Also shown in My links.

## System theme (follow-up)
- Theme switch in the header has three choices: Dark (still the default), Light, System. "System" follows the device's light/dark setting live; the inline script in `index.html` applies it before the app loads (no flash).

## Burn after reading (follow-up)
- New upload option `burnAfterReading=true`: exactly one download (maxDownloads forced to 1), then every file is deleted and the link is retired at once. With several files only "Download all" is offered (per-file downloads answer 400), so one download takes everything.
- New status `burned` (410 `BURNED`): the download page warns before downloading (also while locked), tells the downloader "the link has burned", and tells late visitors why it's gone. Share panel badge "Burns after 1 download"; My links shows "Burned"; one live alert "… was downloaded and burned". Cleanup also retires burn links that were downloaded. New column `shares.burnAfterReading` (migration `add_burn_after_reading`).

## Previews on the download page (follow-up)
- The uploader's browser makes a small preview (max 480 px JPEG) of each image and of a PDF's first page (pdf.js, loaded only when a PDF is picked) and uploads it in the multipart field `thumbnails` (file name = index of its file, e.g. `1.jpg`). Not the file itself, so a preview can't be used to skip the download limit; re-drawing also drops photo metadata such as GPS.
- Server checks each preview (index, at most one per file, ≤ 256 KB, real JPEG/PNG/WebP bytes) and stores it next to the file (`share_files.thumbnailPath`, migration `add_file_thumbnails`). `GET /api/file/:token/thumbnails/:fileId[?ticket]` serves it without counting a download; same rules as the file (live link, unlock ticket for password shares, gone once the file is used up). `/info` reports `hasPreview` per file. Burn-after-reading links get no previews. Deleting/cleanup removes previews too.
- Download page: large preview for a single file, thumbnails in each row for several files.

## Accessibility check (follow-up)
- `e2e/tests/a11y.spec.ts`: axe (`@axe-core/playwright`) scans every page (upload form empty and filled in, share panel, My links, delete confirmation, download pages, burn page, password page, ended links) against WCAG 2.1 A/AA, in both dark and light theme.
- Fixed what it found: the hidden file input now has a name; the "Add description" button's spoken name contains its visible text (voice control); small green/red text uses a darker shade in the light theme (contrast ≥ 4.5:1).

## Storage cap and production trial run (follow-up)
- `MAX_STORAGE_MB` (default 5120, `0` = off): a server-wide limit on everything stored. Usage is summed from the database (files of live links that still have downloads left; expired links count until swept). An upload that would pass it is refused with `507 STORAGE_FULL` and its temporary files are removed; the UI says the server is full and to try later.
- Production build tried end to end on a local machine: refuses to start without `DOWNLOAD_SIGNING_SECRET`, `/healthz` and `/readyz` answer, migrations up to date, upload → preview → download through the built site with no console errors, foreign origins get no CORS access, security headers present. README has a "Running in production" section.

## End-to-end encryption (follow-up)
- Optional "End-to-end encryption" checkbox on the upload form (off by default). The sender's browser encrypts every file, every preview and a manifest holding the sender name, file names, types, sizes and notes with AES-GCM 256 (Web Crypto, a fresh 12-byte IV per item). The key is added to the share link after `#`, so it never reaches the server.
- Upload fields `encrypted=true` and `encryptedManifest`; plain `senderName`/`fileDescriptions` are refused with an encrypted upload. Files are stored as `file-N.bin` (`application/octet-stream`); previews may be 28 bytes larger to fit the IV and tag. `/info` returns `encrypted` and the manifest (hidden until unlocked on password links). New column `shares.encryptedManifest` (migration `add_encrypted_manifest`).
- Download page reads the key from the link, decrypts names, notes, previews and files in the browser; "Download all" unzips the server's zip, decrypts each file and re-zips it with the real names (`fflate`). A missing or wrong key shows a clear message. The share panel and My links show the real names (kept only in the sender's browser) and an "End-to-end encrypted" badge; encrypted links have no direct download link. Password protection still works on top, checked by the server.

## Docker (follow-up)
- `docker compose up -d --build` runs the whole app: PostgreSQL, the backend and an nginx container that serves the built frontend and forwards `/api` (one origin, so no CORS setup). Only Docker is needed.
- One `Dockerfile` with two targets: `backend` (Node 22, runs `prisma migrate deploy` then the API, as the non-root `node` user, health check on `/readyz`) and `web` (nginx with the built frontend; long caching for hashed assets, `.mjs` served as JavaScript so the PDF preview worker loads, accepts uploads up to 120 MB and streams them straight through, so the app's own 100 MB check gives the error message).
- Database and uploads are kept in Docker volumes; the database has no published port. Settings in a root `.env` (`.env.example`): `DOWNLOAD_SIGNING_SECRET` (required), `APP_PORT`, `PUBLIC_BASE_URL`, `POSTGRES_PASSWORD`, `MAX_STORAGE_MB`.
- `docker-compose.yml` no longer starts only a development database on :5432; the README shows a `docker run` line for that.
- CI: a `docker` job builds and starts the stack, checks `/readyz` and `/api/config`, and uploads and downloads a file through nginx.

## HTTPS for production (follow-up)
- `docker-compose.prod.yml` adds a Caddy container on ports 80/443 in front of nginx: automatic Let's Encrypt certificates for `DOMAIN`, HTTP → HTTPS redirect, HTTP/3, gzip/zstd for text, HSTS (not on `localhost`). Run with `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`.
- In that mode `PUBLIC_BASE_URL` is `https://<DOMAIN>` and `TRUST_PROXY=2` (Caddy + nginx), so the backend sees the real client IP and a forged `X-Forwarded-For` is ignored.
- Port 8080 of the `web` container is now bound to `127.0.0.1` by default (`APP_BIND` to change), so a server never exposes plain HTTP next to HTTPS; nginx passes on the original `X-Forwarded-Proto`.
- CI's `docker` job also starts the production mode with `DOMAIN=localhost` and checks HTTPS and the redirect.

## Reports, admin takedown, terms (follow-up)
- "Report this link" on every download page (also while password-locked): reason (illegal, malware/phishing/scam, copyright, private information, other) and optional details (≤ 500 characters). `POST /api/file/:token/report`, its own rate limit (`RATE_LIMIT_REPORT`, default 5 per 15 min). Stored in a new `reports` table.
- `/admin` page, turned on by `ADMIN_TOKEN` (≥ 32 characters; unset = the admin API answers 404). Lists links with open reports (file names hidden for encrypted links), with **Remove link** (deletes the files, link answers 410 `REMOVED`, reports closed) and **Dismiss reports**. The key is checked in constant time and kept only in the browser tab (sessionStorage).
- New status `removed`: the download page says "This link was removed"; the share panel and My links show it too. New column `shares.removedAt` (migration `add_reports`).
- `/terms` page (rules, what is stored and for how long, what stays in the browser, no guarantees), linked from the footer.

## Site fixes (follow-up)
- `POST /api/status` (polled every 15 s by each open tab) has its own rate limit, `RATE_LIMIT_STATUS` (default 600 per 15 min), and no longer counts towards `RATE_LIMIT_API`. Before, two open tabs could lock a visitor out of the whole site.
- Downloads can't be used up by accident: `HEAD` requests answer with the headers only, link-preview bots (WhatsApp, Slack, Telegram, Discord, search engines…) get 403 on the download URLs, and burn-after-reading links no longer show a direct download link.
- Reports are kept after their link is purged (`reports.shareToken`, `shareId` becomes null; migration `keep_reports`) and deleted `REPORT_RETENTION_DAYS` (default 90) after they were sent. Removing an unreported link leaves a record as well. The terms page says so.
- Phones: file rows on the download page fit the screen; password, burn and encryption are folded under "More options" on the upload form (always visible on wider screens).
- New pages open at the top; every page has its own tab title (file names are never put there, so they don't end up in the browser history); ended links have a headline that says what happened.
- Open Graph / Twitter tags and `og.png` for link previews in chats. nginx fills in the site's address.

## Home page intro (follow-up)
- The home page opens with a short intro (`Hero.tsx`) that says what TempLink does, above the upload form. On phones it leaves out the feature list, so the drop zone stays on the first screen.

## Security updates (follow-up)
- Updated packages with known vulnerabilities: `multer` 2.5, `express` 5.3, `express-rate-limit` 8.7, `morgan` 1.12, `axios` 1.23, `react-router-dom` 7.18, Prisma 6.19, plus `proxy-addr`, `body-parser`, `qs` and `path-to-regexp` underneath. `pnpm audit --prod` went from 88 findings to 4, all in packages pinned by the Prisma command line tool and `archiver`.
- nginx sends a strict Content-Security-Policy with the site (only the site's own scripts, styles and connections; no embedding in other sites) and `X-Frame-Options: DENY` (`docker/security-headers.conf`). The small theme script moved from `index.html` to `public/theme.js`, so no inline script is needed.
- CI's `docker` job checks the policy header and the link preview image address.

## Takedown errors and IPv6 password limit (follow-up)
- If a file can't be deleted during a takedown, the answer has `failedFiles`, the admin page shows a warning instead of "its files deleted", and the link's reports stay open so it remains listed with **Delete files again**. If nobody retries, the cleanup job does, and then closes the reports as removed; they can't be dismissed. The link itself stops working either way.
- Password attempts are counted per IPv6 network (/56) instead of per single address, so rotating addresses no longer avoids the limit of 10.

## Browser test of the Docker site (follow-up)
- `pnpm --filter e2e e2e:docker` opens the site from `docker compose up` in Chrome and uses its main features. It fails if the Content-Security-Policy blocks something the pages use, and names what was blocked. CI's `docker` job runs it.

## Migration
Run `pnpm --filter backend migrate:dev` (or `migrate:deploy`): adds `passwordHash`, `deletedAt`, `lastDownloadAt`, `deleteKeyHash`; then `multi_file_shares` (renames `files` → `shares`, adds `share_files`, keeps data); then `add_sender_name`; then `add_file_description`; then `add_burn_after_reading`; then `add_file_thumbnails`; then `add_encrypted_manifest`; then `add_reports`; then `keep_reports`.
