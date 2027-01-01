// Opens the main website pages and emails Greg and info@ if they stop working
// (Greg, 2027-01-01).
//
// Run every 10 minutes by pg_cron (migration 116), which sends the
// MAIL_SYNC_SECRET in x-sync-secret (verify_jwt is off for this function).
// It runs on Supabase, away from the website's own hosting, so it still works
// when the website doesn't. What it checks: _shared/website-check.ts.
//
// Keep this file ASCII-only.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { sendFromInfo } from '../_shared/brevo.ts'
import { checkSite, decide, type State } from '../_shared/website-check.ts'

const TELL = ['greg@turbineenergyuk.co.uk', 'info@turbineenergyuk.co.uk']
const SYNC_SECRET = Deno.env.get('MAIL_SYNC_SECRET')
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b)
  if (ea.length !== eb.length) return false
  let diff = 0
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i]
  return diff === 0
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  if (!SYNC_SECRET) return json({ error: 'Unavailable - MAIL_SYNC_SECRET not configured' }, 503)
  if (!timingSafeEqual(req.headers.get('x-sync-secret') || '', SYNC_SECRET)) return json({ error: 'Forbidden' }, 403)
  try {
    const { data: state, error } = await db.from('website_check').select('first_ok_at, failing_since, fails, told_at').eq('id', 1).single()
    if (error) throw new Error(error.message)
    const bad = await checkSite(), now = new Date()
    let { next, mail } = decide(state as State, bad, now)
    let problem: string | null = null
    if (mail) {
      const results = await Promise.all(TELL.map(to => sendFromInfo(to, 'Turbine Energy', mail!).catch(() => 'The email service did not answer')))
      problem = results.find(Boolean) || null
      // Nobody reached: keep what was there, so the next check tries again.
      if (results.every(Boolean)) next = { ...next, first_ok_at: (state as State).first_ok_at, told_at: (state as State).told_at, failing_since: next.failing_since || (state as State).failing_since }
    }
    const { error: saveError } = await db.from('website_check').update({ ...next, checked_at: now.toISOString(), problems: bad, mail_problem: problem }).eq('id', 1)
    if (saveError) throw new Error(saveError.message)
    return json({ bad: bad.length, mailed: !!mail && !problem })
  } catch (e) {
    console.error(String(e))
    return json({ error: 'Failed' }, 500)
  }
})
