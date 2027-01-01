// What the website check looks at, and when it sends an email.
// Kept apart from the function so it can be tried without the database.
// Keep ASCII-only.

const SITE = 'https://www.turbineenergyuk.co.uk'
// The home page, then the pages that bring in enquiries. Inner pages matter:
// from 19 Dec 2026 to 1 Jan 2027 they were all "Not Found" while the home page worked.
export const PAGES = ['/', '/solar-quote/', '/commercial-solar-quote/', '/boiler-upgrade-scheme/', '/heat-pump-quote/', '/air-conditioning-quote/', '/contact/']
// The cookie banner, which our own plugin adds to every page. If a page opens
// without it, the old site is showing (as on 9 Dec) or the plugin that passes
// enquiries to the CRM is off.
const OURS = 'id="te-consent"'

export type State = { first_ok_at: string | null; failing_since: string | null; fails: number; told_at: string | null }
export type Problem = { page: string; what: string }
export type Mail = { subject: string; text: string; html: string }

async function look(page: string, get: typeof fetch): Promise<string | null> {
  try {
    const r = await get(SITE + page, { headers: { 'User-Agent': 'Turbine website check', 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(20000) })
    const body = await r.text()
    if (r.status === 404) return 'page not found (404)'
    if (!r.ok) return `error ${r.status}`
    return body.includes(OURS) ? null : 'opens, but it is not our normal page'
  } catch { return 'did not answer' }
}

// All together, so a site that hangs still gives an answer in under a minute
// (the function is stopped after 150 seconds). Anything that fails is tried
// again, as the site now and then drops a single connection.
export async function checkSite(get: typeof fetch = fetch, waitMs = 10000): Promise<Problem[]> {
  const run = async (pages: string[]) => (await Promise.all(pages.map(async page => ({ page, what: await look(page, get) })))).filter((r): r is Problem => !!r.what)
  const bad = await run(PAGES)
  if (!bad.length) return []
  await new Promise(r => setTimeout(r, waitMs))
  return run(bad.map(b => b.page))
}

const ukTime = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d)
const mail = (subject: string, lines: string[]): Mail => ({
  subject, text: lines.join('\n\n'),
  html: `<div style="font:15px/1.5 Arial,sans-serif;color:#1d2b24">${lines.map(l => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`).join('')}</div>`,
})

// Two checks in a row must fail before anyone is told, then a reminder once a
// day until it is fixed. `next` is what to keep if the email (if any) is sent.
export function decide(s: State, bad: Problem[], now: Date): { next: State; mail: Mail | null } {
  if (!bad.length) {
    const next = { first_ok_at: s.first_ok_at || now.toISOString(), failing_since: null, fails: 0, told_at: null }
    if (s.told_at) return { next, mail: mail('Website is working again', [`All ${PAGES.length} pages we check are working again, as of ${ukTime(now)}.`, `The problem was first seen ${ukTime(new Date(s.failing_since!))}. Any enquiries people tried to send in between may have been lost.`]) }
    if (!s.first_ok_at) return { next, mail: mail('Website check is now on', [`The website is checked every 10 minutes. All ${PAGES.length} pages are working now.`, 'You will only hear from this again if something stops working.', `Pages checked:\n${PAGES.map(p => SITE + p).join('\n')}`]) }
    return { next, mail: null }
  }
  const since = s.failing_since || now.toISOString(), fails = s.fails + 1
  const next = { ...s, failing_since: since, fails }
  const due = fails >= 2 && (!s.told_at || now.getTime() - Date.parse(s.told_at) >= 24 * 3600e3)
  if (!due) return { next, mail: null }
  const all = bad.length === PAGES.length
  return {
    next: { ...next, told_at: now.toISOString() },
    mail: mail(s.told_at ? 'Website still has a problem' : all ? 'Website is down' : 'Website problem: some pages are not working', [
      `${all ? 'None of the pages we check are' : `${bad.length} of the ${PAGES.length} pages we check ${bad.length === 1 ? 'is not' : 'are not'}`} working. First seen ${ukTime(new Date(since))}.`,
      bad.map(b => `${SITE}${b.page}\n${b.what}`).join('\n'),
      'Enquiries may not be getting through. Consider pausing Google Ads until this is fixed.',
      'You will get an email when it is working again, and a reminder once a day until then.',
    ]),
  }
}
