// Shared by read-supplier-invoice (a bill dropped on invoices.html) and
// supplier-mail-invoices (a bill attached to an email to info@ or jackie@):
// Claude reads a supplier's bill to Turbine Energy (migration 102).
//
// Keep this file ASCII-only (HANDOVER: deploying from Windows turns
// non-ASCII characters in string literals into U+FFFD).

import Anthropic from 'npm:@anthropic-ai/sdk@0.132.1'

export const INVOICE_MODEL = 'claude-opus-5-5'

export type InvoiceRead = {
  doc_kind: 'invoice' | 'credit note' | 'receipt' | 'other'
  supplier: string
  invoice_ref: string
  invoice_date: string
  due_date: string
  net_amount: number | null
  vat_amount: number | null
  gross_amount: number | null
  job_hint: string
  lines: { description: string; amount: number }[]
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['doc_kind', 'supplier', 'invoice_ref', 'invoice_date', 'due_date', 'net_amount', 'vat_amount', 'gross_amount', 'job_hint', 'lines'],
  properties: {
    doc_kind: { type: 'string', enum: ['invoice', 'credit note', 'receipt', 'other'] },
    supplier: { type: 'string' },
    invoice_ref: { type: 'string' },
    invoice_date: { type: 'string' },
    due_date: { type: 'string' },
    net_amount: { type: 'number' },
    vat_amount: { type: 'number' },
    gross_amount: { type: 'number' },
    job_hint: { type: 'string' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['description', 'amount'],
        properties: { description: { type: 'string' }, amount: { type: 'number' } },
      },
    },
  },
}

const SYSTEM_PROMPT = `You read bills sent to Turbine Energy (Turbine Marketing Ltd), a UK solar, battery, heat pump and air conditioning installer, and return the details as data. The bill is from a supplier or subcontractor charging Turbine: wholesalers, scaffolders, electricians, roofers, plumbers, hire firms, fuel, software and so on.

doc_kind:
- "invoice": a bill asking Turbine to pay.
- "credit note": money the supplier gives back to Turbine.
- "receipt": proof of something Turbine already paid for (a card or till receipt, a paid invoice).
- "other": anything else. That includes statements of account (they list several invoices), remittance advice, quotes, order confirmations, delivery notes, price lists, brochures, datasheets, newsletters, and invoices Turbine sent to its own customers (where Turbine Energy or Turbine Marketing is the seller). For "other", fill in what you can and return no lines.

Fields:
- supplier: the trading name of the business charging Turbine, never Turbine itself.
- invoice_ref: the invoice or credit note number, or an empty string.
- invoice_date and due_date: as YYYY-MM-DD. Dates are UK format (day first), so 02/09/2026 is 2026-09-02. Empty string if not shown.
- net_amount, vat_amount, gross_amount: the bill's totals in pounds. gross_amount is the total including VAT, the amount to pay. If there is no VAT, vat_amount is 0 and gross equals net. For a credit note give the amounts as positive numbers. Use 0 when a figure is not shown at all.
- job_hint: anything printed that says which job it is for: a delivery or site address, a customer or site name, a job, order or PO reference. Join them with " / ". Empty string if there is none. Do not use Turbine's own address (Wader Lodge, Back Lane, Cusworth, Doncaster DN5 7TR).
- lines: each charged line as printed, with its amount for the whole line in pounds (net, as shown on the line). Leave out totals, VAT and notes. Delivery or carriage charges are lines too.`

export class InvoiceReadError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

function money(v: unknown): number | null {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}
const isoDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '')

export async function readInvoice(
  anthropic: Anthropic, base64: string, mediaType: string, fileName: string, context: string,
): Promise<InvoiceRead> {
  const source = mediaType === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } }
    : { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } }
  // Passed untyped because the pinned SDK's types may not include
  // output_config or fallbacks (same as price-extract.ts).
  const params = {
    model: INVOICE_MODEL,
    max_tokens: 8000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
    system: SYSTEM_PROMPT,
    messages: [{
      role: 'user',
      content: [source, { type: 'text', text: `File name: ${fileName || 'unknown'}\n${context}`.slice(0, 1500) }],
    }],
  }
  // deno-lint-ignore no-explicit-any
  const res = await anthropic.beta.messages.create(params as any) as Anthropic.Beta.BetaMessage
  if (res.stop_reason === 'refusal') throw new InvoiceReadError('Claude declined to read this file', 422)
  if (res.stop_reason === 'max_tokens') throw new InvoiceReadError('The bill is too long to read in one go', 422)
  const text = res.content.filter(b => b.type === 'text').map(b => (b as { text: string }).text).join('')
  const out = JSON.parse(text)
  const kind = ['invoice', 'credit note', 'receipt', 'other'].includes(out.doc_kind) ? out.doc_kind : 'other'
  const sign = kind === 'credit note' ? -1 : 1
  const signed = (v: unknown) => { const m = money(v); return m == null ? null : Math.abs(m) * sign }
  return {
    doc_kind: kind,
    supplier: String(out.supplier || '').trim().slice(0, 120),
    invoice_ref: String(out.invoice_ref || '').trim().slice(0, 60),
    invoice_date: isoDate(out.invoice_date),
    due_date: isoDate(out.due_date),
    net_amount: signed(out.net_amount),
    vat_amount: signed(out.vat_amount),
    gross_amount: signed(out.gross_amount),
    job_hint: String(out.job_hint || '').trim().slice(0, 500),
    lines: kind === 'other' ? [] : (Array.isArray(out.lines) ? out.lines : [])
      .filter((l: { description?: string }) => l && l.description)
      .slice(0, 200)
      .map((l: { description: string; amount: number }) => ({ description: String(l.description).trim().slice(0, 300), amount: money(l.amount) ?? 0 })),
  }
}

// What a read puts on the supplier_invoices row.
export function invoiceRowFrom(r: InvoiceRead) {
  return {
    status: r.doc_kind === 'other' ? 'not_a_bill' : 'to_check',
    read_error: null,
    doc_kind: r.doc_kind,
    supplier: r.supplier || null,
    invoice_ref: r.invoice_ref || null,
    invoice_date: r.invoice_date || null,
    due_date: r.due_date || null,
    net_amount: r.net_amount,
    vat_amount: r.vat_amount,
    gross_amount: r.gross_amount != null && Math.abs(r.gross_amount) < 1000000 ? r.gross_amount : null,
    job_hint: r.job_hint || null,
    lines: r.lines,
  }
}
