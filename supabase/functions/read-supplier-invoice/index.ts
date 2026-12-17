// Reads a bill dropped on invoices.html (migration 102, Greg 2026-12-14).
// Managers and accounts only. The page has already stored the file in the
// private 'invoices' bucket and added its supplier_invoices row (status
// 'reading'); this has Claude read it and fills the row in, so it shows in
// "To check". Also used to read a bill again after a failed read.
//
// Request:  POST { invoice_id }
// Response: { ok: true, status } or { error }
//
// Keep this file ASCII-only (HANDOVER: deploying from Windows turns
// non-ASCII characters in string literals into U+FFFD).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Anthropic from 'npm:@anthropic-ai/sdk@0.132.1'
import { readInvoice, invoiceRowFrom, InvoiceReadError } from '../_shared/invoice-extract.ts'
import { claudeErrorText } from '../_shared/claude-errors.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY')

const MAX_BYTES = 15 * 1024 * 1024
const MEDIA = ['application/pdf', 'image/jpeg', 'image/png']

const PROD_ORIGIN = 'https://catchsit.github.io'
function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false
  if (origin === PROD_ORIGIN) return true
  return /^http:\/\/localhost(:\d+)?$/.test(origin)
}
function corsHeadersFor(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
  if (isAllowedOrigin(origin)) headers['Access-Control-Allow-Origin'] = origin as string
  return headers
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

Deno.serve(async (req) => {
  const cors = corsHeadersFor(req.headers.get('origin'))
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  if (!ANTHROPIC_API_KEY) return json({ error: 'Claude is not set up (ANTHROPIC_API_KEY missing)' }, 500)

  // Managers and accounts only, checked with the caller's own login.
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
  const { data: { user }, error: authErr } = await authClient.auth.getUser()
  if (authErr || !user) return json({ error: 'Not signed in' }, 401)
  const { data: allowed, error: roleErr } = await authClient.rpc('can_do_costs')
  if (roleErr || !allowed) return json({ error: 'Only a manager or accounts can read bills' }, 403)

  let body: { invoice_id?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad request' }, 400) }
  const id = String(body.invoice_id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Bad request' }, 400)

  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  const { data: inv, error: invErr } = await db.from('supplier_invoices').select('*').eq('id', id).maybeSingle()
  if (invErr || !inv) return json({ error: 'That bill was not found' }, 404)
  if (!['reading', 'failed', 'to_check'].includes(inv.status)) return json({ error: 'This bill has already been dealt with' }, 409)

  const fail = async (message: string, status: number) => {
    await db.from('supplier_invoices').update({ status: 'failed', read_error: message.slice(0, 500) }).eq('id', id)
    return json({ error: message }, status)
  }
  const { data: file, error: dlErr } = await db.storage.from('invoices').download(inv.storage_path)
  if (dlErr || !file) return fail("Couldn't open the file", 500)
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length > MAX_BYTES) return fail('The file is too large (15 MB maximum)', 413)
  const media = MEDIA.includes(inv.content_type) ? inv.content_type
    : /\.pdf$/i.test(inv.file_name) ? 'application/pdf' : /\.png$/i.test(inv.file_name) ? 'image/png' : 'image/jpeg'

  try {
    const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY, timeout: 120000, maxRetries: 1 })
    const base64 = toBase64(bytes)
    const context = 'Dropped on the Invoices page by a member of staff.'
    const read = await readInvoice(anthropic, base64, media, inv.file_name, context)
    const row = invoiceRowFrom(read)
    // Someone who dropped it on the Invoices page meant it as a bill: keep it in To check.
    if (row.status === 'not_a_bill') row.status = 'to_check'
    const { error } = await db.from('supplier_invoices').update(row).eq('id', id)
    if (error) return json({ error: `Saving what was read failed: ${error.message}` }, 500)
    return json({ ok: true, status: row.status })
  } catch (e) {
    if (e instanceof InvoiceReadError) return fail(e.message, e.status)
    if (e instanceof Anthropic.RateLimitError) return fail('Claude is busy. Press Read again in a minute', 429)
    if (e instanceof Anthropic.BadRequestError) return fail("Claude couldn't read that file", 400)
    if (e instanceof Anthropic.APIError) return fail(/credit|billing|balance/i.test(String(e.message || '')) ? claudeErrorText(e) : `Claude error ${e.status}. Press Read again`, 502)
    console.error('read-supplier-invoice failed:', e)
    return fail("Couldn't read the bill. Press Read again", 500)
  }
})
