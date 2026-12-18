// "Ask for a review" (Greg, 2026-12-18): a manager presses the button on a
// "Paid, job closed" entry, sees the email, then sends it. Never automatic.
//
//   { contact_id }               -> { subject, html, to }   (preview only)
//   { contact_id, send: true }   -> { ok, to }              (sends it)
//
// Managers only. New jobs only: the Paid, job closed entry must be logged on
// or after REVIEW_FROM. Once per lead (email_log 'review_request'). Same email
// for every customer, with both the Google and Trustpilot links. From info@
// via Brevo. Keep ASCII-only.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { reviewEmail } from '../_shared/review-email.ts'
import { sendFromInfo } from '../_shared/brevo.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const REVIEW_FROM = '2026-12-18T00:00:00Z'   // Greg: new jobs only
const MAX_EMAILS_PER_DAY = 30
const TYPE = 'review_request'

const PROD_ORIGIN = 'https://catchsit.github.io'
function corsHeadersFor(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
  if (origin && (origin === PROD_ORIGIN || /^http:\/\/localhost(:\d+)?$/.test(origin))) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

Deno.serve(async (req) => {
  const CORS = corsHeadersFor(req.headers.get('Origin'))
  // Problems come back as 200 { error } so the page can show the reason.
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: CORS })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user }, error: authErr } = await authClient.auth.getUser()
  const me = user?.email?.toLowerCase() || ''
  if (authErr || !me.endsWith('@turbineenergyuk.co.uk') || !user?.email_confirmed_at) return json({ error: 'Forbidden' }, 403)
  const { data: manager, error: managerErr } = await db.from('managers').select('email').eq('email', me).maybeSingle()
  if (managerErr || !manager) return json({ error: 'Only a manager can do this' }, 403)

  let b: { contact_id?: string; send?: boolean }
  try { b = await req.json() } catch { return json({ error: 'Invalid JSON body' }, 400) }
  if (!b.contact_id || !/^[0-9a-f-]{36}$/i.test(b.contact_id)) return json({ error: 'contact_id is required' }, 400)

  const { data: entry, error: entryErr } = await db.from('prospect_contacts')
    .select('id, prospect_id, outcome, contacted_at, deleted_at').eq('id', b.contact_id).maybeSingle()
  if (entryErr) return json({ error: 'Loading the lead failed. Please try again.' })
  if (!entry || entry.deleted_at || entry.outcome !== 'Job Closed') return json({ error: 'This "Paid, job closed" entry is no longer on the lead.' })
  if (entry.contacted_at < REVIEW_FROM) return json({ error: 'Review requests are for jobs closed from 18 December 2026 onwards.' })

  const { data: newest, error: newestErr } = await db.from('prospect_contacts').select('id').eq('prospect_id', entry.prospect_id)
    .eq('outcome', 'Job Closed').is('deleted_at', null).order('contacted_at', { ascending: false }).limit(1)
  if (newestErr) return json({ error: 'Loading the lead failed. Please try again.' })
  if (newest?.[0]?.id !== entry.id) return json({ error: 'Use the newest "Paid, job closed" entry on this lead.' })

  const { data: lead } = await db.from('prospects').select('id, customer_name, contact_email, product')
    .eq('id', entry.prospect_id).is('deleted_at', null).maybeSingle()
  if (!lead) return json({ error: 'This lead has been deleted.' })
  const email = (lead.contact_email || '').trim()
  if (!/^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/.test(email)) return json({ error: 'This lead has no valid email address.' })

  const { data: already, error: alreadyErr } = await db.from('email_log').select('id').eq('prospect_id', lead.id)
    .eq('email_type', TYPE).eq('status', 'sent').limit(1)
  if (alreadyErr) return json({ error: 'Loading the email history failed. Please try again.' })
  if (already?.length) return json({ error: 'A review request has already been sent to this customer.' })

  const name = (lead.customer_name || '').trim() || 'there'
  const mail = reviewEmail({ name, product: lead.product })
  if (!b.send) return json({ subject: mail.subject, html: mail.html, to: email })

  const { count, error: countErr } = await db.from('email_log').select('id', { count: 'exact', head: true })
    .eq('email_type', TYPE).gte('created_at', new Date(Date.now() - 86400000).toISOString())
  if (countErr || (count ?? 0) >= MAX_EMAILS_PER_DAY) return json({ error: 'The daily limit for review requests has been reached.' })

  // Claim it first: email_log's unique key means two managers pressing at
  // once send one email.
  const { data: logRow, error: claimErr } = await db.from('email_log').insert({
    prospect_id: lead.id, related_contact_id: entry.id, email_type: TYPE, sequence_no: 1,
    status: 'sent', to_email: email, subject: mail.subject, created_by_email: me,
  }).select('id').single()
  if (claimErr || !logRow) return json({ error: 'A review request has already been sent to this customer.' })

  let problem: string | null
  try {
    problem = await sendFromInfo(email, name, mail)
  } catch {
    return json({ error: "Brevo didn't answer, so the email may or may not have gone. It won't be sent again from this lead." })
  }
  if (problem) {
    const { error } = await db.from('email_log').delete().eq('id', logRow.id)
    if (error) console.error('review-request: release', error.message)
    return json({ error: `The email wasn't sent (${problem}). Please try again.` })
  }
  return json({ ok: true, to: email })
})
