#!/usr/bin/env node
// Move prospect pins from the postcode middle point onto the exact building,
// using the free OS Open UPRN file (Greg 2026-12-08).
//
// postcodes.io gives the centre of a postcode (~15 addresses), so on estates
// and high streets the pin, and the Google roof check that uses it, can land
// on a neighbour. Prospects that carry a UPRN (most energy-certificate rows)
// can be placed exactly instead.
//
// TEST RUN BY DEFAULT: reads only, writes nothing, prints what would change.
// APPLY=1 writes: lat/lng + geocode_source='os-open-uprn', and for pins that
// move more than RECHECK_METRES and already had a roof check, sets
// solar_status back to 'pending' so the roof-check batches redo them.
//
// Usage (Git Bash):
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/relocate-by-uprn.mjs <osopenuprn.zip>
//   add APPLY=1 to write. Needs `unzip` on PATH (Git Bash has it).
//   Optional: FIND="Accident Express|Park Lane Fencing" to report named prospects.

import { createClient } from '@supabase/supabase-js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
const ZIP = process.argv[2];
if (!ZIP) throw new Error('Pass the path to osopenuprn.zip');
const APPLY = process.env.APPLY === '1';
const RECHECK_METRES = 30;
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

function metres(lat1, lng1, lat2, lng2) {
  const R = 6371000, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

async function fetchAll(select, filter) {
  const rows = [];
  let last = null;
  for (;;) {
    let q = db.from('prospects').select(select).order('id').limit(1000);
    q = filter(q);
    if (last) q = q.gt('id', last);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
    last = data[data.length - 1].id;
  }
  return rows;
}

const prospects = await fetchAll('id, uprn, lat, lng, solar_status, source, geocode_source', q => q.not('uprn', 'is', null).or('geocode_source.is.null,geocode_source.neq.os-open-uprn'));
const byUprn = new Map();
for (const p of prospects) {
  const u = String(p.uprn).trim().replace(/\.0+$/, '');
  if (!/^\d+$/.test(u)) continue;
  if (!byUprn.has(u)) byUprn.set(u, []);
  byUprn.get(u).push(p);
}
console.log(`Prospects with a UPRN: ${prospects.length} (${byUprn.size} distinct)`);

// Stream the 2 GB CSV: UPRN,X_COORDINATE,Y_COORDINATE,LATITUDE,LONGITUDE
const found = new Map();
const unzip = spawn('unzip', ['-p', ZIP, '*.csv']);
const rl = createInterface({ input: unzip.stdout, crlfDelay: Infinity });
for await (const line of rl) {
  const c = line.indexOf(',');
  const u = line.slice(0, c);
  if (!byUprn.has(u)) continue;
  const parts = line.split(',');
  found.set(u, { lat: Number(parts[3]), lng: Number(parts[4]) });
}
console.log(`Found in OS Open UPRN: ${found.size}`);

const changes = [];
const bands = { '<30 m': 0, '30-100 m': 0, '100-300 m': 0, '300 m+': 0, 'had no pin': 0 };
let rechecks = 0;
for (const [u, list] of byUprn) {
  const pt = found.get(u);
  if (!pt) continue;
  for (const p of list) {
    const d = p.lat == null ? null : metres(Number(p.lat), Number(p.lng), pt.lat, pt.lng);
    if (d == null) bands['had no pin']++;
    else if (d < 30) bands['<30 m']++;
    else if (d < 100) bands['30-100 m']++;
    else if (d < 300) bands['100-300 m']++;
    else bands['300 m+']++;
    const recheck = d != null && d >= RECHECK_METRES && p.solar_status !== 'pending';
    if (recheck) rechecks++;
    changes.push({ id: p.id, lat: pt.lat, lng: pt.lng, recheck, d });
  }
}
console.log('Distance each pin would move:', bands);
console.log(`Roof checks to redo (moved ${RECHECK_METRES} m+ and already checked): ${rechecks}`);

// Named prospects Greg mentioned, to show whether this run fixes them.
if (process.env.FIND) {
  const re = process.env.FIND;
  const { data: cc } = await db.from('company_classifications').select('prospect_id, company_name').or(re.split('|').map(n => `company_name.ilike.%${n}%`).join(','));
  const { data: direct } = await db.from('prospects').select('id, customer_name, address').or(re.split('|').flatMap(n => [`customer_name.ilike.%${n}%`, `address.ilike.%${n}%`]).join(','));
  const ids = [...new Set([...(cc || []).map(r => r.prospect_id), ...(direct || []).map(r => r.id)])];
  if (ids.length) {
    const { data: rows } = await db.from('prospects').select('id, source, uprn, geocode_source, solar_status, address, postcode').in('id', ids);
    for (const r of rows || []) {
      const name = (cc || []).find(x => x.prospect_id === r.id)?.company_name || (direct || []).find(x => x.id === r.id)?.customer_name || '';
      const ch = changes.find(x => x.id === r.id);
      console.log(`  ${name} | ${r.address} ${r.postcode} | source ${r.source ?? 'epc'} | UPRN ${r.uprn ? 'yes' : 'none'} | ${ch ? `WOULD MOVE ${Math.round(ch.d)} m` : 'not fixed by this'} | roof ${r.solar_status}`);
    }
  } else console.log('  No prospects matched', re);
}

if (process.env.SAMPLE) {
  const big = changes.filter(c => c.d >= 300).sort(() => Math.random() - .5).slice(0, 8);
  const { data: rows } = await db.from('prospects').select('id, address, postcode, lat, lng').in('id', big.map(b => b.id));
  for (const b of big) { const r = rows.find(x => x.id === b.id); console.log(`  ${Math.round(b.d)} m | ${r.postcode} | ${r.lat},${r.lng} -> ${b.lat},${b.lng}`); }
}
if (!APPLY) { console.log('\nTEST RUN: nothing written. Re-run with APPLY=1 to apply.'); process.exit(0); }

let done = 0;
for (const ch of changes) {
  const patch = { lat: ch.lat, lng: ch.lng, geocode_source: 'os-open-uprn' };
  if (ch.recheck) patch.solar_status = 'pending';
  const { error } = await db.from('prospects').update(patch).eq('id', ch.id);
  if (error) { console.error(ch.id, error.message); continue; }
  if (++done % 1000 === 0) console.log(`  ${done} updated`);
}
console.log(`Applied: ${done} pins moved onto their building.`);
