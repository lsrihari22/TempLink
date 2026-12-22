import axios, { type AxiosProgressEvent } from 'axios'
import type {
  AdminActionResponse,
  AdminReportsResponse,
  ApiError,
  ApiSuccess,
  DeleteResponse,
  FileInfoResponse,
  FileUploadResponse,
  PublicConfigResponse,
  ReportReason,
  ReportResponse,
  StatusResponse,
  UnlockResponse,
} from '@templink/shared/types'

// Must include the /api prefix, e.g. https://api.example.com/api. Defaults to same-origin /api
// (Vite proxies it to the backend in dev).
export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '/api').replace(/\/+$/, '')

const client = axios.create({
  baseURL: API_BASE,
  // The backend answers errors with a JSON { error } body; treat every HTTP status as a
  // resolved response so callers can branch on `'error' in body`.
  validateStatus: () => true,
})

const withTicket = (url: string, ticket?: string) => (ticket ? `${url}?ticket=${encodeURIComponent(ticket)}` : url)

/** Everything in the share: the file itself (one-file share) or a zip of all files that have downloads left. */
export function downloadUrl(token: string, ticket?: string): string {
  return withTicket(`${API_BASE}/file/${token}/download`, ticket)
}

/** One file of a share. */
export function fileDownloadUrl(token: string, fileId: string, ticket?: string): string {
  return withTicket(`${API_BASE}/file/${token}/files/${encodeURIComponent(fileId)}/download`, ticket)
}

/** A file's small preview picture (doesn't count as a download). */
export function thumbnailUrl(token: string, fileId: string, ticket?: string): string {
  return withTicket(`${API_BASE}/file/${token}/thumbnails/${encodeURIComponent(fileId)}`, ticket)
}

export async function fetchBytes(url: string): Promise<ApiSuccess<ArrayBuffer> | ApiError> {
  const res = await fetch(url)
  if (res.ok) return { data: await res.arrayBuffer() }
  const body: unknown = await res.json().catch(() => null)
  if (body && typeof body === 'object' && 'error' in body) return body as ApiError
  return { error: { code: 'INTERNAL', message: `Unexpected response (${res.status})` } }
}

export async function getConfig(): Promise<PublicConfigResponse> {
  const res = await client.get<PublicConfigResponse>('/config')
  return res.data
}

/** Share details. With a valid unlock ticket, password-protected shares show their files too. */
export async function getInfo(token: string, ticket?: string): Promise<FileInfoResponse> {
  const res = await client.get<FileInfoResponse>(`/file/${token}/info`, { params: ticket ? { ticket } : undefined })
  return res.data
}

export async function unlock(token: string, password: string): Promise<UnlockResponse> {
  const res = await client.post<UnlockResponse>(`/file/${token}/unlock`, { password })
  return res.data
}

/** Uploader-only: delete the file early using the secret key returned by the upload. */
export async function deleteFile(token: string, deleteKey: string): Promise<DeleteResponse> {
  const res = await client.delete<DeleteResponse>(`/file/${token}`, { data: { deleteKey } })
  return res.data
}

/** Live status of several shares in one request (polled by "My links"). */
export async function getStatuses(tokens: string[]): Promise<StatusResponse> {
  const res = await client.post<StatusResponse>('/status', { tokens })
  return res.data
}

export async function reportShare(token: string, reason: ReportReason, details: string): Promise<ReportResponse> {
  const res = await client.post<ReportResponse>(`/file/${token}/report`, { reason, details })
  return res.data
}

const adminHeaders = (adminKey: string) => ({ Authorization: `Bearer ${adminKey}` })

export async function getReports(adminKey: string): Promise<AdminReportsResponse> {
  const res = await client.get<AdminReportsResponse>('/admin/reports', { headers: adminHeaders(adminKey) })
  return res.data
}

export async function removeReportedShare(adminKey: string, token: string): Promise<AdminActionResponse> {
  const res = await client.post<AdminActionResponse>(`/admin/shares/${token}/remove`, {}, { headers: adminHeaders(adminKey) })
  return res.data
}

export async function dismissReportedShare(adminKey: string, token: string): Promise<AdminActionResponse> {
  const res = await client.post<AdminActionResponse>(`/admin/shares/${token}/dismiss`, {}, { headers: adminHeaders(adminKey) })
  return res.data
}

type UploadOptions = {
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}

function handleProgress(event: AxiosProgressEvent, notify?: (percent: number) => void) {
  if (!notify) return
  const { loaded, total } = event
  if (typeof total === 'number' && total > 0) {
    notify(Math.min(100, Math.round((loaded / total) * 100)))
  }
}

export async function uploadFormData(fd: FormData, options: UploadOptions = {}): Promise<FileUploadResponse> {
  // No Content-Type header: the browser sets the multipart boundary.
  const res = await client.post<FileUploadResponse>('/upload', fd, {
    signal: options.signal,
    onUploadProgress: (event) => handleProgress(event, options.onProgress),
  })
  if (res.data && typeof res.data === 'object') {
    if (!('error' in res.data)) options.onProgress?.(100)
    return res.data
  }
  // Non-JSON response (e.g. a proxy error page)
  return { error: { code: 'INTERNAL', message: `Unexpected response (${res.status})` } }
}
