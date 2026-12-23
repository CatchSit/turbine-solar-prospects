// The survey confirmation email (Greg, 2026-12-23), sent only when someone
// presses "Send confirmation email" on a Survey booked entry. Solar and heat
// pump wording approved by Greg 2026-12-23. Keep ASCII-only.

import { clock, firstName, longDate } from './pockla-email.ts'

const LOGO = 'https://www.turbineenergyuk.co.uk/wordpress/wp-content/uploads/2023/06/Turbine-Energy-logo-resized2.png'
const FONT = 'font-family:Arial,Helvetica,sans-serif;'
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

function needToSee(product: string | null | undefined, commercial: boolean): string {
  if (product === 'ashp') return `Our surveyor will need to see your boiler, hot water cylinder and radiators, your electricity meter and fuse board, and your outside space.`
  if (product === 'ac') return `Our surveyor will need to see the rooms you'd like air conditioning in, your electricity meter and fuse board, and your outside space.`
  return commercial
    ? `Our surveyor will need to see your roof, your electricity meter and your fuse board.`
    : `Our surveyor will need to see your roof, your electricity meter and fuse board, and your loft if you have one.`
}

export function surveyEmail(a: { name: string; date: string; time: string; address: string; product?: string | null; commercial?: boolean }) {
  const when = `${longDate(a.date)} at ${clock(a.time)}`
  const hi = `Hi ${a.name && a.name !== 'there' ? firstName(a.name) : 'there'},`
  const intro = `Your survey with Turbine Energy is booked for:`
  const where = `We'll come to you at ${a.address}.`
  const see = needToSee(a.product, !!a.commercial)
  const home = a.commercial ? `Please make sure someone is there to let us in.` : `Please make sure someone over 18 is home.`
  const change = `If you need to change the time, reply to this email or call 01302 898508.`
  const sign = ['Kind regards,', 'Turbine Energy', '01302 898508', 'www.turbineenergyuk.co.uk']
  const company = ['Turbine Marketing Ltd T/A Turbine Energy, Company No. 08530306', 'Wader Lodge, Back Lane, Cusworth, Doncaster, England DN5 7TR']

  const p = (html: string, gap = 16) => `<p style="${FONT}font-size:15px;line-height:1.6;color:#374151;margin:0 0 ${gap}px">${html}</p>`
  const tel = '<a href="tel:01302898508" style="color:#1F8A52;font-weight:bold;text-decoration:none;white-space:nowrap">01302 898508</a>'
  const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(when)}</title></head>` +
    `<body style="margin:0;padding:0;background:#f4f6f3">` +
    `<div style="display:none;max-height:0;overflow:hidden">Your survey is booked for ${esc(when)}.</div>` +
    `<table ${table} width="100%" style="background:#f4f6f3"><tr><td align="center" style="padding:28px 12px">` +
    `<table ${table} width="560" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden">` +
    `<tr><td align="center" style="background:#ffffff;border-bottom:4px solid #2BA45E;padding:22px 24px 18px"><img src="${LOGO}" alt="Turbine Energy" width="140" height="80" style="display:block;width:140px;height:80px;border:0;${FONT}font-size:20px;font-weight:bold;color:#0C2A1E"></td></tr>` +
    `<tr><td style="padding:32px 28px 28px">` +
    `<p style="${FONT}font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#1F8A52;margin:0 0 12px">Survey booked</p>` +
    p(esc(hi)) + p(esc(intro)) +
    `<table ${table} width="100%" style="margin:0 0 22px"><tr><td style="background:#EBF7F0;border-left:4px solid #2BA45E;border-radius:6px;padding:18px 20px">` +
    `<p style="${FONT}font-size:20px;line-height:1.35;font-weight:bold;color:#111827;margin:0">${esc(longDate(a.date))}</p>` +
    `<p style="${FONT}font-size:20px;line-height:1.35;font-weight:bold;color:#1F8A52;margin:2px 0 0">${esc(clock(a.time))}</p></td></tr></table>` +
    p(esc(where)) + p(esc(`${see} ${home}`)) + p(esc(change).replace('01302 898508', tel)) +
    p(`${sign[0]}<br><strong style="color:#111827">${sign[1]}</strong><br>${tel}<br><a href="https://www.turbineenergyuk.co.uk/" style="color:#1F8A52;text-decoration:none">${sign[3]}</a>`, 0) +
    `</td></tr><tr><td style="background:#f4f6f3;border-top:1px solid #e5e7eb;padding:20px 28px">` +
    `<p style="${FONT}font-size:12px;line-height:1.6;color:#6B7280;margin:0">${company.map(esc).join('<br>')}</p>` +
    `</td></tr></table></td></tr></table></body></html>`

  return {
    subject: `Your survey with Turbine Energy: ${when}`,
    text: [hi, intro, when, where, `${see} ${home}`, change, sign.join('\n'), company.join('\n')].join('\n\n'),
    html,
  }
}
