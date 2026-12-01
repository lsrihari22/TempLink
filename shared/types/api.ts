// Types shared by the frontend. The backend mirrors these shapes (see backend/src/routes/*).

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
  | 'FORBIDDEN';

export type ApiError = { error: { code: ErrorCode; message: string } };
export type ApiSuccess<T> = { data: T };

// GET /api/config
export type PublicConfig = {
  maxFileSizeBytes: number;
  defaultExpiryHours: number;
  maxExpiryHours: number;
  defaultMaxDownloads: number;
  maxDownloadsCap: number;
  passwordMinLength: number;
  passwordMaxLength: number;
};

// POST /api/upload  multipart: file, maxDownloads?, password?, and expiresAt? (ISO date) OR expiresInHours?
export type UploadLinks = {
  relative: { info: string; download: string };
  absolute?: { info: string; download: string } | undefined;
};

export type UploadData = {
  token: string;
  links: UploadLinks;
  file: { originalName: string; mimeType: string; size: number };
  expiresAt: string | Date;
  maxDownloads: number;
  passwordProtected: boolean;
  /** Secret that lets the uploader delete the file early. Shown once, never stored in plain text. */
  deleteKey: string;
};

// GET /api/file/:token/info  (name/type/size are null for locked, password-protected files)
export type FileStatus = 'active' | 'expired' | 'deleted' | 'exhausted';
export type FileInfoData = {
  token: string;
  originalName: string | null;
  mimeType: string | null;
  size: number | null;
  createdAt: string | Date;
  expiresAt: string | Date;
  downloadCount: number;
  maxDownloads: number;
  remainingDownloads: number;
  passwordProtected: boolean;
  status: FileStatus;
};

// POST /api/file/:token/unlock
export type UnlockData = {
  ticket: string;
  ticketExpiresAt: string | Date;
  file: FileInfoData;
};

// DELETE /api/file/:token  { deleteKey }
export type DeleteData = { token: string; deleted: true };

export type PublicConfigResponse = ApiSuccess<PublicConfig> | ApiError;
export type FileUploadResponse = ApiSuccess<UploadData> | ApiError;
export type FileInfoResponse = ApiSuccess<FileInfoData> | ApiError;
export type UnlockResponse = ApiSuccess<UnlockData> | ApiError;
export type DeleteResponse = ApiSuccess<DeleteData> | ApiError;
