// What has to be booked before an install, by the kind of job. The one list
// for the lead page, the calendar and Home (2026-12-24, stage 4A).
//
// It goes by the job's SELECTED quotes (several add up), or by what the lead
// asked about when none is selected. Each task is <key>_done, <key>_name and
// <key>_na on install_checklists (044); who is booked and when is in
// install_bookings (111), which keeps those three in step.
const INSTALL_TASKS = [
  { key: 'scaffold',    label: 'Scaffold',    short: 'scaffold' },
  { key: 'electrician', label: 'Electrician', short: 'electrician' },
  { key: 'roofer',      label: 'Roofer',      short: 'roofer' },
  { key: 'plumber',     label: 'Plumber',     short: 'plumber' },
  { key: 'installer',   label: 'Installer',   short: 'installer' },   // air con (093)
  { key: 'kit',         label: 'Kit',         short: 'kit order' },   // ordered from a supplier, no firm or dates
];
const INSTALL_NEEDS = {
  solar: ['scaffold', 'electrician', 'roofer', 'kit'],
  ashp:  ['scaffold', 'electrician', 'plumber', 'kit'],
  ac:    ['installer', 'kit'],
  maint: ['electrician'],
};
// Only some of these jobs need them: added by hand (install_checklists.extra_tasks).
const INSTALL_OPTIONAL = { maint: ['roofer', 'kit'] };

// Same rule as migration 108, for quotes from before quotes had a type.
function typeOfQuote(o, lead) {
  if (INSTALL_NEEDS[o.quote_type]) return o.quote_type;
  const name = o.label || '', price = Number(o.quote_price) || 0;
  if (/annual|inspection|mainten|servic|clean/i.test(name) || (lead?.lead_type === 'commercial' && price > 0 && price <= 500)) return 'maint';
  if (/\bashp\b|heat ?pump|air source/i.test(name)) return 'ashp';
  if (/air ?con|split system/i.test(name)) return 'ac';
  return ['ashp', 'ac'].includes(lead?.product) ? lead.product : 'solar';
}
function installTypes(quotes, lead) {
  const has = new Set((quotes || []).filter(o => o.is_selected).map(o => typeOfQuote(o, lead)));
  const types = Object.keys(INSTALL_NEEDS).filter(t => has.has(t));
  return types.length ? types : [INSTALL_NEEDS[lead?.product] ? lead.product : 'solar'];
}
// What this job needs, plus anything added, booked, named or marked N/A on it,
// so a booking never drops out of sight when the selected quote changes.
function installTasksFor(types, checklist) {
  const c = checklist || {};
  return INSTALL_TASKS.filter(({ key }) => types.some(t => INSTALL_NEEDS[t]?.includes(key)) || c.extra_tasks?.includes(key)
    || c[`${key}_done`] || c[`${key}_name`] || c[`${key}_na`]);
}
function installExtrasFor(types, checklist) {
  const shown = installTasksFor(types, checklist);
  return INSTALL_TASKS.filter(t => !shown.includes(t) && types.some(x => INSTALL_OPTIONAL[x]?.includes(t.key)));
}
function installOutstanding(types, checklist) {
  return installTasksFor(types, checklist).filter(({ key }) => !checklist?.[`${key}_done`] && !checklist?.[`${key}_na`]);
}
