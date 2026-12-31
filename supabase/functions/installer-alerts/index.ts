// Tells installer firms when they are booked, moved or taken off a job, and
// the lead's rep when a firm finishes (Greg, 2026-12-31).
//
// Run every 5 minutes by pg_cron (migration 115), which sends the
// MAIL_SYNC_SECRET in x-sync-secret (verify_jwt is off for this function).
// The database decides what is due and to whom (installer_alerts_take,
// migration 114): changes wait 15 minutes, so a mistake put right is not sent.
//
// Keep this file ASCII-only.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { sendFromInfo } from '../_shared/brevo.ts'
import { finishMail, firmMessage, type BookingAlert, type FinishAlert } from '../_shared/installer-messages.ts'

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
async function rpc(name: string, args?: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, args)
  if (error) throw new Error(`${name}: ${error.message}`)
  return data
}

// True if at least one phone was accepted. A phone that has removed the app is forgotten.
async function push(tokens: string[], message: { title: string; body: string }, job: string): Promise<boolean> {
  if (!tokens.length) return false
  const r = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(tokens.map(to => ({ to, ...message, sound: 'default', data: { job } }))),
    signal: AbortSignal.timeout(20000),
  })
  if (!r.ok) return false
  const tickets = (await r.json())?.data
  if (!Array.isArray(tickets)) return false
  for (const [i, t] of tickets.entries()) if (t?.details?.error === 'DeviceNotRegistered') await rpc('installer_device_gone', { p_token: tokens[i] })
  return tickets.some(t => t?.status === 'ok')
}

async function tellFirm(list: BookingAlert[]): Promise<string | null> {
  const a = list[0], message = firmMessage(list)
  const app = await push(a.tokens, message.push, a.job).catch(() => false)
  let problem = 'No email or app for this firm', mailed = false
  if (a.email) {
    // No answer from Brevo may still mean it went: a repeat is better than a missed job.
    const failed = await sendFromInfo(a.email, a.firm_name, message.mail).catch(() => 'The email service did not answer')
    mailed = !failed
    problem = failed || ''
  }
  const how = [app && 'app', mailed && 'email'].filter(Boolean).join(' and ') || null
  for (const b of list) {
    await rpc('installer_alert_sent', { p_job: b.job, p_trade: b.trade, p_firm: b.firm, p_from: b.from, p_to: b.to, p_how: how, p_problem: how ? null : problem, p_stop: !a.email && !a.tokens.length })
  }
  return how
}

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  if (!SYNC_SECRET) return json({ error: 'Unavailable - MAIL_SYNC_SECRET not configured' }, 503)
  if (!timingSafeEqual(req.headers.get('x-sync-secret') || '', SYNC_SECRET)) return json({ error: 'Forbidden' }, 403)
  try {
    const due = await rpc('installer_alerts_take') as { bookings: BookingAlert[]; finished: FinishAlert[] }
    const groups = new Map<string, BookingAlert[]>()
    for (const b of due.bookings) groups.set(`${b.firm} ${b.job}`, [...(groups.get(`${b.firm} ${b.job}`) || []), b])
    let told = 0, failed = 0
    // One that goes wrong must not stop the rest.
    for (const list of groups.values()) {
      try { if (await tellFirm(list)) told++; else failed++ } catch (e) { failed++; console.error('booking alert', list[0].job, String(e)) }
    }
    for (const f of due.finished) {
      try {
        const to = /^[^@\s]+@turbineenergyuk\.co\.uk$/i.test(f.rep || '') ? f.rep! : 'info@turbineenergyuk.co.uk'
        const problem = await sendFromInfo(to, 'Turbine Energy', finishMail(f)).catch(() => 'no answer')
        await rpc('installer_finish_sent', { p_job: f.job, p_trade: f.trade, p_firm: f.firm, p_at: f.at, p_ok: !problem })
        if (problem) failed++; else told++
      } catch (e) { failed++; console.error('finish alert', f.job, String(e)) }
    }
    return json({ told, failed })
  } catch (e) {
    console.error(String(e))
    return json({ error: 'Failed' }, 500)
  }
})
