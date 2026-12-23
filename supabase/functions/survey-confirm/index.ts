// "Send confirmation email" on a Survey booked entry (Greg, 2026-12-23): the
// person checks the email, then sends it. Never automatic.
//
//   { contact_id }               -> { subject, html, to }   (preview only)
//   { contact_id, send: true }   -> { ok, to }              (sends it)
//
// Managers, or the person the lead is assigned to. Everything in the email
// comes from the lead and the Survey booked entry, never the request. Each
// entry sends once (email_log's unique key); a rebooking is a new entry and
// can send again. From info@ via Brevo. Keep ASCII-only.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { londonNow } from '../_shared/pockla-email.ts'
import { surveyEmail } from '../_shared/survey-email.ts'
import { sendFromInfo } from '../_shared/brevo.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const MAX_EMAILS_PER_DAY = 30
const TYPE = 'survey_confirm'
// Outcomes that close or park a lead: never email those customers.
const CLOSED = new Set(['Not Interested', 'Already Has Solar', 'Enquiring Only', 'Not Suitable', 'Lost On Price', 'Lost To Competitor',
  'Cancelled', 'Invalid Details', 'Duplicate', 'Never Enquired', 'Unreachable', 'Recontact Later'])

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

const hhmm = (t: string | null) => (t || '').slice(0, 5)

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
  if (managerErr) return json({ error: 'Checking your access failed. Please try again.' })

  let b: { contact_id?: string; send?: boolean }
  try { b = await req.json() } catch { return json({ error: 'Invalid JSON body' }, 400) }
  if (!b.contact_id || !/^[0-9a-f-]{36}$/i.test(b.contact_id)) return json({ error: 'contact_id is required' }, 400)

  const { data: survey, error: meetErr } = await db.from('prospect_contacts')
    .select('id, prospect_id, outcome, follow_up_date, appointment_time, deleted_at').eq('id', b.contact_id).maybeSingle()
  if (meetErr) return json({ error: 'Loading the survey failed. Please try again.' })
  if (!survey || survey.deleted_at || survey.outcome !== 'Survey Booked') return json({ error: 'This survey is no longer on the lead.' })
  const { data: lead } = await db.from('prospects').select('id, customer_name, contact_email, address, postcode, product, lead_type, assigned_to_email')
    .eq('id', survey.prospect_id).is('deleted_at', null).maybeSingle()
  if (!lead) return json({ error: 'This lead has been deleted.' })
  if (!manager && (lead.assigned_to_email || '').toLowerCase() !== me) return json({ error: 'Only a manager, or the person this lead is assigned to, can send this.' }, 403)
  const date = survey.follow_up_date || '', time = hhmm(survey.appointment_time)
  if (!date || !time) return json({ error: 'This survey has no time. Log Survey booked again with a date and time, then send.' })
  if (`${date}T${time}` <= londonNow()) return json({ error: 'That time has already passed.' })
  if (date > londonNow(new Date(Date.now() + 90 * 86400000)).slice(0, 10)) return json({ error: 'That date is more than 3 months away. Please check it.' })

  // Only the newest booking on the lead, and only if it hasn't been cancelled.
  const { data: newest, error: newestErr } = await db.from('prospect_contacts').select('id, outcome').eq('prospect_id', survey.prospect_id)
    .in('outcome', ['Survey Booked', 'Survey Cancelled']).is('deleted_at', null).order('contacted_at', { ascending: false }).limit(1)
  if (newestErr) return json({ error: 'Loading the lead failed. Please try again.' })
  if (newest?.[0]?.outcome === 'Survey Cancelled') return json({ error: 'This survey has been cancelled, so no email was sent.' })
  if (newest?.[0]?.id !== survey.id) return json({ error: 'This survey has been rebooked. Send the confirmation from the newest Survey booked entry.' })

  const email = (lead.contact_email || '').trim()
  if (!/^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/.test(email)) return json({ error: 'This lead has no valid email address.' })
  const street = (lead.address || '').trim(), postcode = (lead.postcode || '').trim()
  const address = street && postcode && !street.toUpperCase().includes(postcode.toUpperCase()) ? `${street}, ${postcode}` : (street || postcode)
  if (!address) return json({ error: 'This lead has no address. Add it to the lead before confirming the survey.' })

  const { data: latest, error: latestErr } = await db.from('prospect_contacts').select('outcome').eq('prospect_id', lead.id)
    .is('deleted_at', null).order('contacted_at', { ascending: false }).limit(1)
  if (latestErr) return json({ error: 'Loading the lead failed. Please try again.' })
  if (CLOSED.has(latest?.[0]?.outcome)) return json({ error: 'This lead is closed, so no email was sent.' })

  const { data: already, error: alreadyErr } = await db.from('email_log').select('id').eq('related_contact_id', survey.id)
    .eq('email_type', TYPE).eq('status', 'sent').limit(1)
  if (alreadyErr) return json({ error: 'Loading the email history failed. Please try again.' })
  if (already?.length) return json({ error: 'A confirmation has already been sent for this booking.' })

  const name = (lead.customer_name || '').trim() || 'there'
  const mail = surveyEmail({ name, date, time, address, product: lead.product, commercial: lead.lead_type === 'commercial' })
  if (!b.send) return json({ subject: mail.subject, html: mail.html, to: email })

  const { count, error: countErr } = await db.from('email_log').select('id', { count: 'exact', head: true })
    .eq('email_type', TYPE).gte('created_at', new Date(Date.now() - 86400000).toISOString())
  if (countErr || (count ?? 0) >= MAX_EMAILS_PER_DAY) return json({ error: 'The daily limit for confirmation emails has been reached.' })

  // Claim it first: email_log's unique key means two people pressing at
  // once send one email.
  const { data: logRow, error: claimErr } = await db.from('email_log').insert({
    prospect_id: lead.id, related_contact_id: survey.id, email_type: TYPE, sequence_no: 1,
    status: 'sent', to_email: email, subject: mail.subject, created_by_email: me,
  }).select('id').single()
  if (claimErr || !logRow) return json({ error: 'A confirmation has already been sent for this booking.' })

  let problem: string | null
  try {
    problem = await sendFromInfo(email, name, mail)
  } catch {
    return json({ error: "Brevo didn't answer, so the email may or may not have gone. Check with the customer. It won't be sent again from this entry." })
  }
  if (problem) {
    const { error } = await db.from('email_log').delete().eq('id', logRow.id)
    if (error) console.error('survey-confirm: release', error.message)
    return json({ error: `The email wasn't sent (${problem}). Please try again.` })
  }
  return json({ ok: true, to: email })
})
