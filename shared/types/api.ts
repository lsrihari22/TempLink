// Types shared by the frontend. The backend mirrors these shapes (see backend/src/routes/*).
// A "share" is one link; it contains one or more files.

export type ErrorCode =
  | 'NOT_FOUND'
  | 'DELETED'
  | 'EXPIRED'
  | 'LIMIT_REACHED'
  | 'BAD_REQUEST'
  | 'INTERNAL'
  | 'RATE_LIMITED'
  | 'INVALID_FILE'
  | 'PASSWORD_REQUIRED'
  | 'INVALID_PASSWORD'
  | 'FORBIDDEN'
  | 'BURNED'
  | 'REMOVED'
  | 'UNAUTHORIZED'
  /** 507: the server-wide storage cap (MAX_STORAGE_MB) is reached; try again later. */
  | 'STORAGE_FULL';

export type ApiError = { error: { code: ErrorCode; message: string } };
export type ApiSuccess<T> = { data: T };

// GET /api/config
export type PublicConfig = {
  /** Per file. */
  maxFileSizeBytes: number;
  /** Files per share. */
  maxFiles: number;
  /** All files of one upload together. */
  maxTotalSizeBytes: number;
  defaultExpiryHours: number;
  maxExpiryHours: number;
  defaultMaxDownloads: number;
  maxDownloadsCap: number;
  passwordMinLength: number;
  passwordMaxLength: number;
};

// POST /api/upload  multipart: files (repeatable), maxDownloads?, password?, expiresAt? (ISO) OR expiresInHours?,
//                  senderName? (max 60 chars, shown to recipients),
//                  fileDescriptions? (JSON array of strings|null, same order as the files, max 300 chars each),
//                  burnAfterReading? ("true": exactly one download, then the whole link is destroyed),
//                  thumbnails? (preview pictures made in the browser; file name = index of their file, e.g. "0.jpg")
export type UploadLinks = {
  relative: { info: string; download: string };
  absolute?: { info: string; download: string } | undefined;
};

export type SharedFile = {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  /** Optional note from the uploader (max 300 chars, may contain line breaks). */
  description?: string | null;
  /** A small preview picture exists (GET /api/file/:token/thumbnails/:fileId). Older entries may lack it. */
  hasPreview?: boolean;
};

export type UploadData = {
  token: string;
  links: UploadLinks;
  files: SharedFile[];
  totalSize: number;
  expiresAt: string | Date;
  /** Applies to each file separately. */
  maxDownloads: number;
  passwordProtected: boolean;
  /** Who shared it, as typed by the uploader (null = anonymous). Older saved entries may lack it. */
  senderName?: string | null;
  /** One download destroys the whole link. Older saved entries may lack it. */
  burnAfterReading?: boolean;
  encrypted?: boolean;
  encryptionKey?: string;
  /** Secret that lets the uploader delete the share early. Shown once, never stored in plain text. */
  deleteKey: string;
};

// GET /api/file/:token/info  (files is empty and totalSize null while a password-protected share is locked)
/** 'burned' = a burn-after-reading link whose one download has happened. */
export type FileStatus = 'active' | 'expired' | 'deleted' | 'exhausted' | 'burned' | 'removed';
export type FileInfoItem = SharedFile & { downloadCount: number; remainingDownloads: number };
export type FileInfoData = {
  token: string;
  files: FileInfoItem[];
  fileCount: number;
  totalSize: number | null;
  createdAt: string | Date;
  expiresAt: string | Date;
  maxDownloads: number;
  passwordProtected: boolean;
  /** Who shared it (also shown while a password-protected share is locked). */
  senderName: string | null;
  /** One download destroys the whole link (shown as a warning, also while locked). */
  burnAfterReading: boolean;
  encrypted?: boolean;
  encryptedManifest?: string | null;
  status: FileStatus;
};

// POST /api/file/:token/unlock
export type UnlockData = {
  ticket: string;
  ticketExpiresAt: string | Date;
  share: FileInfoData;
};

// DELETE /api/file/:token  { deleteKey }
export type DeleteData = { token: string; deleted: true };

// POST /api/status  { tokens: string[] }  – live status of several shares at once (for "My links")
// 'missing' = the token is unknown (never existed, or purged some time after it ended).
export type ShareStatusItem = {
  token: string;
  status: FileStatus | 'missing';
  expiresAt: string | Date | null;
  maxDownloads: number | null;
  /** Download count per file id (no names: those stay private for password-protected shares). */
  downloads: Record<string, number>;
};
export type StatusData = { shares: ShareStatusItem[] };

export type ReportReason = 'illegal' | 'malware' | 'copyright' | 'privacy' | 'other';
export type ReportData = { token: string; reported: true };

export type ReportedShare = {
  token: string;
  status: FileStatus | 'missing';
  createdAt: string | Date | null;
  expiresAt: string | Date | null;
  fileCount: number;
  totalSize: number;
  passwordProtected: boolean;
  encrypted: boolean;
  burnAfterReading: boolean;
  files: { name: string; mimeType: string; size: number }[];
  reports: { id: string; reason: ReportReason; details: string | null; createdAt: string | Date }[];
};
export type AdminReportsData = { shares: ReportedShare[] };
export type AdminActionData = { token: string; resolvedReports: number; failedFiles?: number; removed?: true; dismissed?: true };

export type PublicConfigResponse = ApiSuccess<PublicConfig> | ApiError;
export type FileUploadResponse = ApiSuccess<UploadData> | ApiError;
export type FileInfoResponse = ApiSuccess<FileInfoData> | ApiError;
export type UnlockResponse = ApiSuccess<UnlockData> | ApiError;
export type DeleteResponse = ApiSuccess<DeleteData> | ApiError;
export type StatusResponse = ApiSuccess<StatusData> | ApiError;
export type ReportResponse = ApiSuccess<ReportData> | ApiError;
export type AdminReportsResponse = ApiSuccess<AdminReportsData> | ApiError;
export type AdminActionResponse = ApiSuccess<AdminActionData> | ApiError;
