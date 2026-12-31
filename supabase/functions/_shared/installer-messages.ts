// What installer firms and the office are told (Greg, 2026-12-31). The app
// message shows on a locked phone and passes through Expo and Apple, so it
// never names the customer; the email to the firm does. Keep ASCII-only.

export interface BookingAlert {
  job: string; trade: string; firm: string; kind: 'new' | 'moved' | 'off'
  from: string | null; to: string | null; was_from: string | null; was_to: string | null
  firm_name: string; email: string | null; customer: string | null; address: string | null; postcode: string | null
  still: boolean     // has other work on this job
  tokens: string[]
}
export interface FinishAlert {
  job: string; trade: string; firm: string; at: string; firm_name: string; rep: string | null
  customer: string | null; address: string | null; postcode: string | null; photos: number
  left: { trade: string; firm_name: string }[]
}

const LOGO = 'https://www.turbineenergyuk.co.uk/wordpress/wp-content/uploads/2023/06/Turbine-Energy-logo-resized2.png'
const FONT = 'font-family:Arial,Helvetica,sans-serif;'
const CRM = 'https://catchsit.github.io/turbine-solar-prospects/crm.html'
const TRADES: Record<string, string> = { scaffold: 'Scaffold', electrician: 'Electrician', roofer: 'Roofer', plumber: 'Plumber', installer: 'Installer' }
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const trade = (t: string) => TRADES[t] || t

// "Tue 12 Jan" or "Tue 12 to Wed 13 Jan". Days come as YYYY-MM-DD.
export function days(from: string, to: string | null): string {
  const part = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o }).replace(',', '')
  const full = (d: string) => part(d, { weekday: 'short', day: 'numeric', month: 'short' })
  if (!to || to === from) return full(from)
  return `${from.slice(0, 7) === to.slice(0, 7) ? part(from, { weekday: 'short', day: 'numeric' }) : full(from)} to ${full(to)}`
}
const place = (a: { address: string | null; postcode: string | null }) => {
  const address = oneLine(a.address || ''), postcode = oneLine(a.postcode || '')
  return postcode && !address.toLowerCase().includes(postcode.toLowerCase()) ? [address, postcode].filter(Boolean).join(', ') : address
}

function layout(label: string, intro: string, rows: [string, string][], after: string[], button?: [string, string]): string {
  const p = (html: string) => `<p style="${FONT}font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px">${html}</p>`
  const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(label)}</title></head>` +
    `<body style="margin:0;padding:0;background:#f4f6f3"><table ${table} width="100%" style="background:#f4f6f3"><tr><td align="center" style="padding:28px 12px">` +
    `<table ${table} width="560" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden">` +
    `<tr><td align="center" style="border-bottom:4px solid #2BA45E;padding:22px 24px 18px"><img src="${LOGO}" alt="Turbine Energy" width="140" height="80" style="display:block;width:140px;height:80px;border:0"></td></tr>` +
    `<tr><td style="padding:28px"><p style="${FONT}font-size:20px;font-weight:bold;color:#111827;margin:0 0 14px">${esc(label)}</p>${p(esc(intro))}` +
    `<table ${table} width="100%" style="margin:0 0 20px;background:#EBF7F0;border-radius:6px">` +
    rows.map(([k, v]) => `<tr><td style="${FONT}font-size:14px;color:#4B5563;padding:9px 14px;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="${FONT}font-size:15px;font-weight:bold;color:#111827;padding:9px 14px 9px 0">${esc(v)}</td></tr>`).join('') +
    `</table>${after.map(t => p(esc(t))).join('')}` +
    (button ? `<a href="${esc(button[1])}" style="${FONT}display:inline-block;background:#1F8A52;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none;padding:12px 20px;border-radius:6px">${esc(button[0])}</a>` : '') +
    `</td></tr></table></td></tr></table></body></html>`
}
const plain = (label: string, intro: string, rows: [string, string][], after: string[]) =>
  [label, intro, rows.map(([k, v]) => `${k}: ${v}`).join('\n'), ...after].join('\n\n')

const LABEL = { new: 'New job', moved: 'Job dates changed', off: 'Job cancelled' }
// Everything one firm needs to know about one job, as one message.
export function firmMessage(list: BookingAlert[]) {
  const a = list[0], kinds = new Set(list.map(b => b.kind)), kind = kinds.size === 1 && !(a.kind === 'off' && a.still) ? a.kind : null
  const label = kind ? LABEL[kind] : 'Job changed'
  const line = (b: BookingAlert) => b.kind === 'off' ? `no longer needed ${days(b.was_from!, b.was_to)}`
    : b.kind === 'moved' ? `now ${days(b.from!, b.to)} (was ${days(b.was_from!, b.was_to)})` : days(b.from!, b.to)
  const push = {
    title: label,
    body: `${list.map(b => `${trade(b.trade)}: ${line(b)}`).join('. ')}.${kind === 'off' ? '' : ' Tap to see it.'}`,
  }
  const intro = kind === 'new' ? `Hi, Turbine Energy has booked ${a.firm_name} for a job.`
    : kind === 'off' ? `Hi, ${a.firm_name} is no longer booked for this job. Please don't go to site.`
    : `Hi, the booking for ${a.firm_name} on this job has changed.`
  const rows: [string, string][] = [['Customer', oneLine(a.customer || 'Customer')], ['Address', place(a) || 'Ask the office'], ...list.map(b => [trade(b.trade), line(b)] as [string, string])]
  const after = [...(kind === 'off' || !a.tokens.length ? [] : ['The job is in the InstallHubGo app, with photos and any notes.']), 'Any questions, ring the office on 01302 898508 or reply to this email.']
  return { push, mail: { subject: !kind ? `${label}, please check the dates` : `${label}: ${kind === 'off' ? days(a.was_from!, a.was_to) : days(a.from!, a.to)}`, text: plain(label, intro, rows, after), html: layout(label, intro, rows, after) } }
}

export function finishMail(f: FinishAlert) {
  const customer = oneLine(f.customer || 'Customer'), all = !f.left.length
  const at = new Date(f.at).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const label = all ? 'All booked work finished' : 'Work finished'
  const intro = `${f.firm_name} has marked their work as finished.`
  const rows: [string, string][] = [['Customer', customer], ['Address', place(f) || 'Not on the lead'], ['Work', trade(f.trade)], ['Finished', at], ['Their photos', f.photos ? String(f.photos) : 'None yet']]
  const after = [all ? 'Every firm booked on this job has now finished.' : `Still to finish: ${f.left.map(l => `${trade(l.trade)} (${l.firm_name})`).join(', ')}.`]
  const link = `${CRM}?lead=${encodeURIComponent(f.job)}#install`
  return { subject: oneLine(`${label}: ${customer}, ${trade(f.trade).toLowerCase()}`).slice(0, 200), text: plain(label, intro, rows, [...after, link]), html: layout(label, intro, rows, after, ['Open the lead', link]) }
}
