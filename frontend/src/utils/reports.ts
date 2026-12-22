import type { ReportReason } from '@templink/shared/types'

export const MAX_REPORT_DETAILS_LENGTH = 500

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'illegal', label: 'Illegal content (e.g. child abuse, terrorism)' },
  { value: 'malware', label: 'Malware, phishing or a scam' },
  { value: 'copyright', label: 'Copyright infringement' },
  { value: 'privacy', label: 'Private information shared without consent' },
  { value: 'other', label: 'Something else' },
]

export function reasonLabel(reason: ReportReason): string {
  return REPORT_REASONS.find((r) => r.value === reason)?.label ?? reason
}
