// When a Claude call fails for a reason that would fail every document
// (busy, down, out of credit, key turned off), the mail importers put the
// document back and stop the run, so nothing is marked "Couldn't read" just
// because the account had a problem (Greg 2026-12-17: credits ran out).
//
// Keep this file ASCII-only.

import Anthropic from 'npm:@anthropic-ai/sdk@0.132.1'

export function claudeUnavailable(e: unknown): boolean {
  if (!(e instanceof Anthropic.APIError)) return false
  const status = e.status ?? 0
  if (e instanceof Anthropic.RateLimitError || status >= 500) return true
  if (status === 401 || status === 402 || status === 403) return true
  return /credit|billing|balance|quota/i.test(String(e.message || ''))
}

export function claudeErrorText(e: unknown): string {
  if (!(e instanceof Anthropic.APIError)) return (e as Error)?.message || 'Unknown error'
  if (/credit|billing|balance/i.test(String(e.message || ''))) return 'Claude credits have run out. Top up, then press Read again'
  return `Claude error ${e.status}`
}
