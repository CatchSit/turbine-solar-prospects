// The review request email (Greg, 2026-12-18): one email with a Google button
// and a Trustpilot button, sent only when a manager presses "Ask for a
// review" on a "Paid, job closed" entry. Every customer gets the same email
// with both links: no asking only happy customers (Google, Trustpilot and the
// DMCC Act all ban that), and no incentives. Keep ASCII-only.

import { firstName } from './pockla-email.ts'

export const GOOGLE_REVIEW_URL = 'https://g.page/r/CbavH49uyQBYEAE/review'
// Trustpilot free plan: a plain link to the write-a-review page (reviews show
// as not verified). The paid Invitation API would replace this.
export const TRUSTPILOT_REVIEW_URL = 'https://uk.trustpilot.com/evaluate/turbineenergyuk.co.uk'

const LOGO = 'https://www.turbineenergyuk.co.uk/wordpress/wp-content/uploads/2023/06/Turbine-Energy-logo-resized2.png'
const FONT = 'font-family:Arial,Helvetica,sans-serif;'
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

export function systemWords(product: string | null | undefined): string {
  if (product === 'ashp') return 'new heat pump'
  if (product === 'ac') return 'new air conditioning'
  return 'new solar system'
}

export function reviewEmail(a: { name: string; product?: string | null }) {
  const hi = `Hi ${firstName(a.name || 'there')},`
  const thanks = `Thank you for choosing Turbine Energy for your ${systemWords(a.product)}. We hope you're enjoying it.`
  const ask = `If you have a minute, we'd be really grateful for a short review. We're a local business, and a lot of our work comes from people reading what our customers say. You can leave one on Google, Trustpilot, or both.`
  const help = `If anything isn't right, just reply to this email or call us on 01302 898508 (Monday to Friday, 8:30am to 5:30pm) and we'll sort it.`
  const bye = `Thank you again.`
  const sign = ['Kind regards,', 'Turbine Energy', '01302 898508', 'www.turbineenergyuk.co.uk']
  const company = ['Turbine Marketing Ltd T/A Turbine Energy, Company No. 08530306', 'Wader Lodge, Back Lane, Cusworth, Doncaster, England DN5 7TR']

  const p = (html: string, gap = 16) => `<p style="${FONT}font-size:15px;line-height:1.6;color:#374151;margin:0 0 ${gap}px">${html}</p>`
  const tel = '<a href="tel:01302898508" style="color:#1F8A52;font-weight:bold;text-decoration:none;white-space:nowrap">01302 898508</a>'
  const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
  const button = (href: string, label: string, bg: string) =>
    `<td align="center" style="padding:6px"><a href="${href}" target="_blank" style="display:inline-block;${FONT}font-size:15px;font-weight:bold;color:#ffffff;background:${bg};text-decoration:none;padding:13px 22px;border-radius:8px;white-space:nowrap">${label}</a></td>`
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>How did we do?</title></head>` +
    `<body style="margin:0;padding:0;background:#f4f6f3">` +
    `<div style="display:none;max-height:0;overflow:hidden">Thank you for choosing Turbine Energy. A quick review would really help us.</div>` +
    `<table ${table} width="100%" style="background:#f4f6f3"><tr><td align="center" style="padding:28px 12px">` +
    `<table ${table} width="560" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden">` +
    `<tr><td align="center" style="background:#ffffff;border-bottom:4px solid #2BA45E;padding:22px 24px 18px"><img src="${LOGO}" alt="Turbine Energy" width="140" height="80" style="display:block;width:140px;height:80px;border:0;${FONT}font-size:20px;font-weight:bold;color:#0C2A1E"></td></tr>` +
    `<tr><td style="padding:32px 28px 28px">` +
    `<p style="${FONT}font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#1F8A52;margin:0 0 12px">How did we do?</p>` +
    p(esc(hi)) + p(esc(thanks)) + p(esc(ask), 20) +
    `<table ${table} align="center" style="margin:0 auto 22px"><tr>` +
    button(GOOGLE_REVIEW_URL, 'Review us on Google', '#1F8A52') + button(TRUSTPILOT_REVIEW_URL, 'Review us on Trustpilot', '#0C2A1E') +
    `</tr></table>` +
    p(esc(help).replace('01302 898508', tel)) + p(esc(bye)) +
    p(`${sign[0]}<br><strong style="color:#111827">${sign[1]}</strong><br>${tel}<br><a href="https://www.turbineenergyuk.co.uk/" style="color:#1F8A52;text-decoration:none">${sign[3]}</a>`, 0) +
    `</td></tr><tr><td style="background:#f4f6f3;border-top:1px solid #e5e7eb;padding:20px 28px">` +
    `<p style="${FONT}font-size:12px;line-height:1.6;color:#6B7280;margin:0">${company.map(esc).join('<br>')}</p>` +
    `</td></tr></table></td></tr></table></body></html>`

  return {
    subject: 'Thank you from Turbine Energy: how did we do?',
    text: [hi, thanks, ask, `Review us on Google: ${GOOGLE_REVIEW_URL}`, `Review us on Trustpilot: ${TRUSTPILOT_REVIEW_URL}`, help, bye, sign.join('\n'), company.join('\n')].join('\n\n'),
    html,
  }
}
