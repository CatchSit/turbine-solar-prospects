// Supplier bills from email -> Invoices page (migration 102, Greg 2026-12-14).
//
// Run every 10 minutes by pg_cron (migration 103), which sends the
// MAIL_SYNC_SECRET in x-sync-secret (verify_jwt is off for this function).
// Uses the same Microsoft Graph app as mail-sync and supplier-mail-prices,
// reading the mailboxes in invoice_mail_mailboxes (info@ and jackie@).
//
// A PDF attachment is read when the email looks like a bill: it comes from
// a wholesaler or from a sender whose bills were filed before, or the subject
// or file name says invoice, bill, receipt or credit note. Emails from our
// own addresses are skipped. Claude reads each one (_shared/invoice-extract.ts);
// bills land in "To check" on invoices.html, anything else is marked "Not a
// bill" (it can be put back on the page). Nothing is filed to a job here:
// a person checks every bill first. A file is kept once (SHA-256 unique), so
// the same bill sent to both mailboxes is only read the first time.
//
// Keep this file ASCII-only (HANDOVER: deploying from Windows turns
// non-ASCII characters in string literals into U+FFFD).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Anthropic from 'npm:@anthropic-ai/sdk@0.132.1'
import { readInvoice, invoiceRowFrom, InvoiceReadError } from '../_shared/invoice-extract.ts'
import { claudeUnavailable, claudeErrorText } from '../_shared/claude-errors.ts'

const SUPABASE_URL              = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const SYNC_SECRET      = Deno.env.get('MAIL_SYNC_SECRET')
const MS_TENANT_ID     = Deno.env.get('MS_TENANT_ID')
const MS_CLIENT_ID     = Deno.env.get('MS_CLIENT_ID')
const MS_CLIENT_SECRET = Deno.env.get('MS_CLIENT_SECRET')
const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY')

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

// Same wholesalers as supplier-mail-prices.
const WHOLESALER_DOMAINS = ['ukgreentech.co.uk', 'yesss.co.uk', 'logicool-ac.com', 'rexel.co.uk']
const OWN_DOMAINS = ['turbineenergyuk.co.uk', 'turbineenergyuk.com']
const BILL_WORDS = /invoice|\binv[\s_.-]?\d|\bbill\b|receipt|credit[\s_-]?note|\bcn[\s_-]?\d/i
// Not bills: skipped unless the file name itself says invoice/bill/credit note
// (Greg 2026-12-17, to save reading them).
const NOT_BILL_WORDS = /statement|remittance|quotation|\bquote\b|order[\s_-]?(confirmation|acknowledg)|delivery[\s_-]?note|despatch|dispatch[\s_-]?note|price[\s_-]?list|proforma|pro[\s_-]forma/i
const PAGE_SIZE = 50
const MAX_PDF_BYTES = 15 * 1024 * 1024
const STOP_STARTING_AFTER_MS = 100000   // no new Claude call after this; keeps a run inside the Edge Function time limit
const STUCK_AFTER_MINUTES = 15          // a bill left "reading" by a run that was cut off is read again

function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b)
  if (ea.length !== eb.length) return false
  let diff = 0
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i]
  return diff === 0
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

// -- Microsoft Graph (same app and pattern as supplier-mail-prices) ------
async function graphToken(): Promise<string> {
  const r = await fetch(`https://login.microsoftonline.com/${MS_TENANT_ID}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: MS_CLIENT_ID!, client_secret: MS_CLIENT_SECRET!,
      scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
    }),
  })
  const j = await r.json()
  if (!r.ok || !j.access_token) throw new Error(`Microsoft sign-in failed: ${j.error || r.status} ${j.error_description || ''}`.slice(0, 400))
  return j.access_token
}

async function graphGet(token: string, url: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) })
    if (r.status === 429 || r.status >= 500) {
      const wait = Number(r.headers.get('Retry-After')) || 2 ** attempt * 2
      await new Promise(res => setTimeout(res, wait * 1000))
      continue
    }
    const j = await r.json()
    if (!r.ok) throw new Error(`Graph ${r.status}: ${j?.error?.code || ''} ${j?.error?.message || ''}`.slice(0, 400))
    return j
  }
  throw new Error('Graph: too many retries')
}

type GraphMessage = {
  id: string; subject?: string; receivedDateTime: string
  from?: { emailAddress?: { address?: string } }
}
type GraphAttachment = { id: string; name?: string; contentType?: string; size?: number; isInline?: boolean; '@odata.type'?: string }

const domainOf = (address: string) => address.toLowerCase().split('@')[1] || ''
const fromDomain = (address: string, domains: string[]) => {
  const d = domainOf(address)
  return !!d && domains.some(x => d === x || d.endsWith('.' + x))
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')
}

type Run = { started: number; read: number; bills: number; anthropic: Anthropic; knownDomains: string[] }

// Stores the file and claims it for this run. Returns the row id, or null
// when it is already kept (or another run is reading it right now).
async function claimBill(row: Record<string, unknown>, bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  const { data: existing } = await db.from('supplier_invoices').select('id, status, created_at').eq('content_hash', row.content_hash as string).maybeSingle()
  if (existing) {
    const stuck = existing.status === 'reading' && Date.parse(existing.created_at) < Date.now() - STUCK_AFTER_MINUTES * 60000
    if (!stuck) return null
    const { data: retaken } = await db.from('supplier_invoices').update({ created_at: new Date().toISOString(), read_error: null })
      .eq('id', existing.id).eq('status', 'reading').select('id')
    return retaken?.[0]?.id ?? null
  }
  const { error: upErr } = await db.storage.from('invoices').upload(row.storage_path as string, bytes, { contentType: 'application/pdf', upsert: false })
  if (upErr && !/exists/i.test(upErr.message)) throw new Error(`Saving the file failed: ${upErr.message}`)
  const { data, error } = await db.from('supplier_invoices').insert({ ...row, status: 'reading' }).select('id').single()
  if (!error) return data.id
  if (error.code === '23505') return null
  throw new Error(`Saving the bill failed: ${error.message}`)
}

async function readAttachment(token: string, run: Run, mailbox: string, msg: GraphMessage, att: GraphAttachment) {
  const base = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(msg.id)}`
  const full = await graphGet(token, `${base}/attachments/${encodeURIComponent(att.id)}`)
  const content = String(full.contentBytes || '')
  if (!content) return
  const bytes = Uint8Array.from(atob(content), c => c.charCodeAt(0))
  const hash = await sha256Hex(bytes)
  const name = (att.name || 'bill.pdf').replace(/[^\w.\- ]+/g, '_').slice(-120)
  const id = await claimBill({
    content_hash: hash, storage_path: `email/${hash.slice(0, 16)}/${name}`,
    file_name: (att.name || 'bill.pdf').slice(0, 200), file_size_bytes: bytes.length, content_type: 'application/pdf',
    source: 'email', mailbox, sender: msg.from?.emailAddress?.address || null,
    subject: (msg.subject || '').slice(0, 300), received_at: msg.receivedDateTime,
  }, bytes)
  if (!id) return
  run.read++
  try {
    const context = `Emailed to ${mailbox} by ${msg.from?.emailAddress?.address || 'unknown'}, subject: ${msg.subject || ''}`
    const read = await readInvoice(run.anthropic, content, 'application/pdf', att.name || '', context)
    const row = invoiceRowFrom(read)
    if (row.status === 'to_check') run.bills++
    await db.from('supplier_invoices').update(row).eq('id', id)
  } catch (e) {
    const message = e instanceof InvoiceReadError ? e.message : claudeErrorText(e)
    // Busy, down or out of credit would fail every bill: leave this one to be read next run, and stop.
    if (claudeUnavailable(e)) {
      await db.from('supplier_invoices').update({ created_at: new Date(0).toISOString() }).eq('id', id)
      throw e
    }
    await db.from('supplier_invoices').update({ status: 'failed', read_error: String(message).slice(0, 500) }).eq('id', id)
  }
}

function looksLikeBill(msg: GraphMessage, run: Run): boolean {
  const from = msg.from?.emailAddress?.address || ''
  if (!from || fromDomain(from, OWN_DOMAINS)) return false
  return fromDomain(from, WHOLESALER_DOMAINS) || fromDomain(from, run.knownDomains) || BILL_WORDS.test(msg.subject || '')
}

// Returns the receivedDateTime it got through (the next run starts there).
async function syncMailbox(token: string, run: Run, mailbox: string, since: string): Promise<{ through: string; done: boolean }> {
  let through = since
  let url: string | null = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/messages` +
    `?$filter=${encodeURIComponent(`receivedDateTime ge ${since} and hasAttachments eq true`)}` +
    `&$orderby=receivedDateTime asc&$top=${PAGE_SIZE}&$select=id,subject,from,receivedDateTime`
  while (url) {
    const page = await graphGet(token, url)
    for (const msg of (page.value || []) as GraphMessage[]) {
      const from = msg.from?.emailAddress?.address || ''
      if (from && !fromDomain(from, OWN_DOMAINS)) {
        const base = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(msg.id)}`
        const atts = await graphGet(token, `${base}/attachments?$select=id,name,contentType,size,isInline`)
        const billEmail = looksLikeBill(msg, run)
        const pdfs = ((atts.value || []) as GraphAttachment[]).filter(a =>
          !a.isInline && (a['@odata.type'] || '').endsWith('fileAttachment') && (a.size || 0) <= MAX_PDF_BYTES &&
          ((a.contentType || '').toLowerCase().includes('pdf') || /\.pdf$/i.test(a.name || '')) &&
          (billEmail || BILL_WORDS.test(a.name || '')) &&
          (BILL_WORDS.test(a.name || '') || !NOT_BILL_WORDS.test(`${msg.subject || ''} ${a.name || ''}`)))
        for (const att of pdfs) {
          // Out of time: stop before this message, so the next run starts with it.
          if (Date.now() - run.started > STOP_STARTING_AFTER_MS) return { through, done: false }
          await readAttachment(token, run, mailbox, msg, att)
        }
      }
      through = msg.receivedDateTime
    }
    url = page['@odata.nextLink'] || null
    if (url && Date.now() - run.started > STOP_STARTING_AFTER_MS) return { through, done: false }
  }
  return { through, done: true }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  if (!SYNC_SECRET) return json({ error: 'Unavailable - MAIL_SYNC_SECRET not configured' }, 503)
  if (!timingSafeEqual(req.headers.get('x-sync-secret') || '', SYNC_SECRET)) return json({ error: 'Forbidden' }, 403)
  if (!MS_TENANT_ID || !MS_CLIENT_ID || !MS_CLIENT_SECRET) return json({ error: 'Unavailable - Microsoft secrets not configured' }, 503)
  if (!ANTHROPIC_API_KEY) return json({ error: 'Unavailable - ANTHROPIC_API_KEY not configured' }, 503)

  const { data: mailboxes, error } = await db.from('invoice_mail_mailboxes').select('*').eq('enabled', true).order('mailbox')
  if (error) return json({ error: `Loading mailboxes failed: ${error.message}` }, 500)
  // Senders whose bills were filed before count as suppliers from now on.
  const { data: filed } = await db.from('supplier_invoices').select('sender').eq('status', 'filed').not('sender', 'is', null).limit(2000)
  const knownDomains = [...new Set((filed || []).map(f => domainOf(f.sender)).filter(d => d && !OWN_DOMAINS.includes(d)))]

  let token: string
  try { token = await graphToken() } catch (e) { return json({ error: (e as Error).message }, 502) }
  const run: Run = {
    started: Date.now(), read: 0, bills: 0, knownDomains,
    anthropic: new Anthropic({ apiKey: ANTHROPIC_API_KEY, timeout: 120000, maxRetries: 1 }),
  }
  const results: Record<string, unknown>[] = []
  for (const mb of mailboxes || []) {
    if (Date.now() - run.started > STOP_STARTING_AFTER_MS) break
    let lastError: string | null = null
    let through = mb.synced_through
    try {
      const r = await syncMailbox(token, run, mb.mailbox, mb.synced_through)
      through = r.through
      results.push({ mailbox: mb.mailbox, through, caught_up: r.done })
    } catch (e) {
      lastError = String((e as Error).message || e).slice(0, 500)
      results.push({ mailbox: mb.mailbox, error: lastError })
    }
    await db.from('invoice_mail_mailboxes').update({
      synced_through: through, last_run_at: new Date().toISOString(), last_error: lastError,
    }).eq('mailbox', mb.mailbox)
  }
  return json({ ok: true, read: run.read, bills: run.bills, mailboxes: results })
})
