// A manager sets, switches off or switches on an installer firm's app login
// (Greg, 2026-12-24, new look stage 4B). Called from Settings, Installers.
//
//   { installer_id, action: 'password', password }   first login, or a reset
//   { installer_id, action: 'off' | 'on' }
//
// Managers only. The login always uses the email saved on the firm. The
// password goes straight to Supabase sign-in: never stored, logged or sent
// back. Every change signs out all phones using that login (migration 112).
// Accounts that aren't already linked to the firm are never touched.
//
// Keep ASCII-only.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })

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

const taken = (e: { code?: string; message?: string }) => e.code === 'email_exists' || /already (been )?registered/i.test(e.message || '')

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

  let b: { installer_id?: string; action?: string; password?: string }
  try { b = await req.json() } catch { return json({ error: 'Invalid JSON body' }, 400) }
  if (!b.installer_id || !/^[0-9a-f-]{36}$/i.test(b.installer_id)) return json({ error: 'installer_id is required' }, 400)
  if (!['password', 'off', 'on'].includes(b.action || '')) return json({ error: 'Unknown action' }, 400)

  const [{ data: firm, error: firmErr }, { data: login, error: loginErr }] = await Promise.all([
    db.from('installers').select('id, name, email, active').eq('id', b.installer_id).maybeSingle(),
    db.from('installer_logins').select('auth_user_id, email').eq('installer_id', b.installer_id).maybeSingle(),
  ])
  if (firmErr || loginErr) return json({ error: 'Loading the firm failed. Please try again.' })
  if (!firm) return json({ error: 'That firm is no longer on the list.' })

  const save = (userId: string, email: string, on: boolean | null) =>
    db.rpc('installer_login_save', { p_installer: firm.id, p_user: userId, p_email: email, p_on: on, p_by: me })

  if (b.action === 'off' || b.action === 'on') {
    if (!login) return json({ error: 'This firm has no login yet.' })
    if (b.action === 'on' && !firm.active) return json({ error: 'This firm isn\'t active. Tick Active first.' })
    const { error } = await save(login.auth_user_id, login.email, b.action === 'on')
    if (error) { console.error('login save failed:', error.message); return json({ error: 'Not changed. Please try again.' }) }
    return json({ ok: true })
  }

  const password = typeof b.password === 'string' ? b.password : ''
  if (password.length < 10) return json({ error: 'Use at least 10 characters.' })
  if (new TextEncoder().encode(password).length > 72) return json({ error: 'That password is too long.' })
  if (!firm.active) return json({ error: 'This firm isn\'t active. Tick Active first.' })
  const email = (firm.email || '').trim().toLowerCase()
  if (!email) return json({ error: 'Add the firm\'s email first.' })
  // A Turbine address opens the whole CRM, so an installer must never have one.
  if (/@([^@]*\.)?turbineenergyuk\./.test(email)) return json({ error: 'Use the firm\'s own email, not a Turbine one.' })

  let userId = login?.auth_user_id, made = false
  if (userId) {
    const { error } = await db.auth.admin.updateUserById(userId, { email, password, email_confirm: true })
    if (error) return json({ error: taken(error) ? 'That email already has an account. Use another one for this firm.' : `Password not set: ${error.message}` })
  } else {
    const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true })
    if (error || !data.user) return json({ error: error && taken(error) ? 'That email already has an account. Use another one for this firm.' : `Login not made: ${error?.message || 'no reply'}` })
    userId = data.user.id; made = true
  }
  // null: a login that was switched off stays off. Only "on" turns it on.
  const { error } = await save(userId, email, null)
  if (error) {
    console.error('login save failed:', error.message)
    if (made) await db.auth.admin.deleteUser(userId)   // never leave an account that belongs to nobody
    return json({ error: made ? 'Login not made. Please try again.' : 'The password changed, but phones already signed in may still be. Set it again.' })
  }
  return json({ ok: true })
})
