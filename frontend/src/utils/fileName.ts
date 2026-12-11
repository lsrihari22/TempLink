/** "report.final.pdf" → { base: "report.final", ext: ".pdf" }. Names like ".env" have no extension. */
export function splitName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return { base: name, ext: '' }
  return { base: name.slice(0, dot), ext: name.slice(dot) }
}

export const MAX_NAME_LENGTH = 200
/** Per-file description limit (same as the server, backend/src/middleware/validation.ts). */
export const MAX_DESCRIPTION_LENGTH = 300

// Characters Windows refuses in file names (recipients save the file under this name), plus control chars.
// eslint-disable-next-line no-control-regex -- control characters are exactly what we want to reject
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/

/** Why a new file name (the part before the extension) can't be used, or null if it's fine. */
export function fileNameProblem(base: string): string | null {
  const trimmed = base.trim()
  if (!trimmed) return 'Enter a name.'
  if (FORBIDDEN.test(trimmed)) return 'Names can’t contain / \\ : * ? " < > |'
  if (trimmed.length > MAX_NAME_LENGTH) return `Keep it under ${MAX_NAME_LENGTH} characters.`
  return null
}
