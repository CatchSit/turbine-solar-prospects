// Has a customer been emailed their quote? (Greg, 2026-12-23)
//
// Only certain when an email that really went out (never a draft) from a
// Turbine mailbox to the lead's own address carried the very PDF saved on one
// of that lead's quotes: the same bytes, checked by SHA-256. Then the lead moves
// to "Quote sent" by itself, forward only, logged in Activity with an Undo
// (undo_auto_quote_sent, migration 108). Anything less certain stays with the
// usual suggestion for a person to apply.
//
// Keep this file ASCII-only (see mail-sync).

export type Attachment = { id: string; name?: string; contentType?: string; size?: number; isInline?: boolean }
export type QuotePdf = { file_name: string | null; category: string | null; file_size_bytes: number | null; storage_path: string }
export type Contact = { outcome: string; contacted_at: string }

const MAX_PDF_BYTES = 25 * 1024 * 1024
// The Proposal Generator's own quote and proposal files (not its contracts).
const OWN_QUOTE_FILE = /-(proposal|quote)-20\d\d-\d\d-\d\d/i
// Not a quote going out for the first time: at Quote or later, or finished with.
const NOT_FORWARD = new Set(['Quote Sent', 'Negotiating', 'Survey Booked', 'Survey Completed', 'Converted', 'Contract Signed',
  'DNO Submitted', 'DNO Approved', 'Scheduled for Install', 'Completed', 'Job Closed'])
const CLOSED = new Set(['Not Interested', 'Already Has Solar', 'Enquiring Only', 'Not Suitable', 'Lost On Price', 'Lost To Competitor',
  'Cancelled', 'Invalid Details', 'Duplicate', 'Never Enquired', 'Unreachable'])

export function canMoveToQuoteSent(contacts: Contact[]): boolean {
  if (contacts.some(c => NOT_FORWARD.has(c.outcome))) return false
  const latest = [...contacts].sort((a, b) => Date.parse(b.contacted_at) - Date.parse(a.contacted_at))[0]
  return !latest || !CLOSED.has(latest.outcome)
}

export function quotePdfs(docs: QuotePdf[]): QuotePdf[] {
  return docs.filter(d => /\.pdf$/i.test(d.file_name || '') && (d.category === 'design' || (!d.category && OWN_QUOTE_FILE.test(d.file_name || ''))))
}

// "Smith-Proposal-2026-12-01 (1).pdf" is a second download of the same file.
const plainName = (n?: string | null) => (n || '').toLowerCase().replace(/\s*\(\d+\)(?=\.pdf$)/, '').replace(/[^a-z0-9.]+/g, '')

// Worth downloading to compare: the same name, or about the same size (Graph's
// size counts a little more than the file itself).
function couldBe(a: Attachment, d: QuotePdf): boolean {
  if (plainName(a.name) === plainName(d.file_name)) return true
  return !!a.size && !!d.file_size_bytes && Math.abs(a.size - d.file_size_bytes) <= Math.max(2048, d.file_size_bytes * 0.02)
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
}

// The saved quote PDF that was attached, or null.
export async function sentQuotePdf(attachments: Attachment[], docs: QuotePdf[],
                                   attachmentBytes: (id: string) => Promise<ArrayBuffer>,
                                   savedBytes: (path: string) => Promise<ArrayBuffer | null>): Promise<QuotePdf | null> {
  const saved = quotePdfs(docs)
  const hashes = new Map<string, string | null>()
  for (const a of attachments) {
    if (a.isInline || !/\.pdf$/i.test(a.name || '') || (a.size || 0) > MAX_PDF_BYTES) continue
    const maybe = saved.filter(d => couldBe(a, d))
    if (!maybe.length) continue
    const sent = await sha256(await attachmentBytes(a.id))
    for (const d of maybe) {
      if (!hashes.has(d.storage_path)) {
        const bytes = await savedBytes(d.storage_path)
        hashes.set(d.storage_path, bytes ? await sha256(bytes) : null)
      }
      if (hashes.get(d.storage_path) === sent) return d
    }
  }
  return null
}

// When the entry goes in Activity: when the email went, but never before the
// newest entry, or the lead wouldn't show as "Quote sent".
export function quoteSentAt(sentAt: string, contacts: Contact[]): string {
  const newest = Math.max(0, ...contacts.map(c => Date.parse(c.contacted_at) || 0))
  return new Date(Math.max(Date.parse(sentAt), newest + 1000)).toISOString()
}
