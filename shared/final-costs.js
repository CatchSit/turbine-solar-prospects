// Final costs (migration 095, Greg 2026-12-04): what a won job really cost
// against what was quoted. Shared by crm.html (the Final costs section) and
// home.html (Jobs won profit, Costs to come), so both add up the same way.
//
// job_cost_quotes: the quoted figures of each selected option, fixed at
//   "Contract signed, deposit paid".
// job_cost_lines: what it really cost. A cost with no lines cost what was
//   quoted. Extras (extra_*) are costs that weren't on the quote.
// Amounts include VAT, as the quote costs do.

const FC_KEYS = [
  { key: "kit_price",          label: "Kit",               invoice: true },
  { key: "scaffold_price",     label: "Scaffold",          invoice: true },
  { key: "electrical_cost",    label: "Electrical",        invoice: true },
  { key: "roofer_cost",        label: "Roofer",            invoice: true },
  { key: "plumbing_cost",      label: "Plumbing",          invoice: true },
  { key: "heat_loss_epc_cost", label: "Heat loss and EPC", invoice: true },
  { key: "mcs_cost",           label: "MCS",               invoice: false },
  { key: "fuel_cost",          label: "Fuel",              invoice: false },
  { key: "commission_cost",    label: "Commission",        invoice: false },
];
const FC_EXTRA = { extra_materials: "Materials", extra_labour: "Labour", extra_other: "Other" };
const FC_INVOICE = { not_in: "Not in yet", in: "Invoice in", none_needed: "No invoice needed" };

function fcNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

// One option: { rows: [{ key, label, quoted, actual, lines, waiting }], extras, quotedTotal, actualTotal, waiting: [labels] }
function fcOptionSummary(quote, lines) {
  const mine = lines.filter(l => l.quote_option_id === quote.quote_option_id && !l.deleted_at);
  const waiting = [];
  const rows = FC_KEYS.map(k => {
    const ls = mine.filter(l => l.cost_key === k.key);
    const quoted = quote[k.key] == null ? null : fcNum(quote[k.key]);
    const actual = ls.length ? ls.reduce((t, l) => t + fcNum(l.amount), 0) : fcNum(quoted);
    // Waiting for an invoice: a cost that needs one, quoted or entered, with
    // no lines yet or a line still "Not in yet".
    const due = k.invoice && (fcNum(quoted) !== 0 || ls.length)
      && (!ls.length || ls.some(l => l.invoice_status === "not_in"));
    if (due) waiting.push(k.label);
    return { key: k.key, label: k.label, quoted, actual, lines: ls, waiting: due, show: quoted != null && fcNum(quoted) !== 0 || ls.length > 0 };
  });
  const extras = mine.filter(l => FC_EXTRA[l.cost_key]);
  extras.forEach(l => { if (l.invoice_status === "not_in") waiting.push(`Extra ${FC_EXTRA[l.cost_key].toLowerCase()}`); });
  const quotedTotal = rows.reduce((t, r) => t + fcNum(r.quoted), 0);
  const actualTotal = rows.reduce((t, r) => t + r.actual, 0) + extras.reduce((t, l) => t + fcNum(l.amount), 0);
  return { quote, rows, extras, quotedTotal, actualTotal, waiting, price: quote.quote_price == null ? null : fcNum(quote.quote_price) };
}

// A whole job (several selected options add up, 094). quotes = the fixed
// quotes of options still selected. The lead cost counts once per job.
function fcJobSummary(job, quotes, lines) {
  const options = quotes.map(q => fcOptionSummary(q, lines));
  const leadCost = fcNum(job?.lead_cost);
  const quoted = options.reduce((t, o) => t + o.quotedTotal, 0) + leadCost;
  const actual = options.reduce((t, o) => t + o.actualTotal, 0) + leadCost;
  const price = options.some(o => o.price != null) ? options.reduce((t, o) => t + fcNum(o.price), 0) : null;
  return {
    options, leadCost, quoted, actual, price,
    profitQuoted: price == null ? null : price - quoted,
    profitNow: price == null ? null : price - actual,
    waiting: options.flatMap(o => o.waiting),
    final: !!job?.costs_final,
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { FC_KEYS, FC_EXTRA, FC_INVOICE, fcOptionSummary, fcJobSummary };
}
