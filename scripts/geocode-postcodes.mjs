#!/usr/bin/env node
// Fill lat/lng on `prospects` rows using postcodes.io's free bulk endpoint.
//
// Free/hosted, built on the same ONSPD data a from-scratch pipeline would
// use. Fine for a pilot-sized dataset (low thousands of postcodes -> tens
// of bulk requests). If this ever scales to a national run, switch to a
// local ONSPD CSV join instead — both to avoid hammering a free public
// service at that volume, and because a local copy is more robust for bulk
// work. Keep that swap isolated to this script.
//
// Exact building first (2026-12-08): with OS_UPRN_ZIP set to the free OS
// Open UPRN download, a row that carries a UPRN is placed on its building
// (geocode_source 'os-open-uprn'). The postcode middle point is only the
// fallback, because it can sit on a neighbour's roof and the roof check
// uses the pin. postcodes.io is still called for every row, to backfill
// local_authority. Without OS_UPRN_ZIP the script warns and falls back to
// postcodes only (scripts/relocate-by-uprn.mjs can fix those pins later).
//
// Usage (Git Bash, needs `unzip` on PATH):
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... OS_UPRN_ZIP=/path/to/osopenuprn.zip node scripts/geocode-postcodes.mjs

import { createClient } from '@supabase/supabase-js';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const SUPABASE_URL              = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY env vars');
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const BULK_ENDPOINT = 'https://api.postcodes.io/postcodes';
const BATCH_SIZE = 100; // postcodes.io bulk cap per request
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function geocodeBatch(postcodes) {
  const resp = await fetch(BULK_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ postcodes }),
  });
  if (!resp.ok) throw new Error(`postcodes.io ${resp.status}: ${await resp.text()}`);
  const { result } = await resp.json();
  return result; // [{ query, result: { latitude, longitude, ... } | null }]
}

async function fetchPendingRows() {
  const rows = [];
  const PAGE = 1000; // PostgREST's default max-rows cap — must page past it explicitly
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from('prospects')
      .select('id, postcode, local_authority, uprn')
      .is('lat', null)
      .not('postcode', 'is', null)
      .range(from, from + PAGE - 1);
    if (error) throw new Error(JSON.stringify(error));
    rows.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return rows;
}

const cleanUprn = u => String(u ?? '').trim().replace(/\.0+$/, '');

// Exact building points for the UPRNs we need, streamed from the 2 GB CSV
// (UPRN,X_COORDINATE,Y_COORDINATE,LATITUDE,LONGITUDE).
async function loadUprnPoints(rows) {
  const zip = process.env.OS_UPRN_ZIP;
  const wanted = new Set(rows.map(r => cleanUprn(r.uprn)).filter(u => /^\d+$/.test(u)));
  if (!zip) {
    console.warn('OS_UPRN_ZIP not set: placing by postcode only. Pins may sit on a neighbour; run scripts/relocate-by-uprn.mjs afterwards.');
    return new Map();
  }
  const points = new Map();
  if (!wanted.size) return points;
  const rl = createInterface({ input: spawn('unzip', ['-p', zip, '*.csv']).stdout, crlfDelay: Infinity });
  for await (const line of rl) {
    const u = line.slice(0, line.indexOf(','));
    if (!wanted.has(u)) continue;
    const parts = line.split(',');
    points.set(u, { lat: Number(parts[3]), lng: Number(parts[4]) });
  }
  console.log(`Exact building points found: ${points.size} of ${wanted.size} UPRNs`);
  return points;
}

async function main() {
  const rows = await fetchPendingRows();

  console.log(`Prospects needing geocoding: ${rows.length}`);
  if (!rows.length) return;
  const uprnPoints = await loadUprnPoints(rows);
  let exact = 0;

  let geocoded = 0;
  let failed = 0;

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const postcodes = batch.map(r => r.postcode);
    const results = await geocodeBatch(postcodes);

    const updates = [];
    results.forEach((entry, idx) => {
      const row = batch[idx];
      const pt = uprnPoints.get(cleanUprn(row.uprn));
      if (entry.result || pt) {
        const update = pt
          ? { id: row.id, lat: pt.lat, lng: pt.lng, source: 'os-open-uprn' }
          : { id: row.id, lat: entry.result.latitude, lng: entry.result.longitude, source: 'postcodes.io' };
        if (pt) exact++;
        // Only backfill when the row has no local_authority already — never
        // overwrite an EPC-sourced value with postcodes.io's naming, which
        // may not match (e.g. "Leeds" vs whatever EPC's own label was).
        if (!row.local_authority && entry.result?.admin_district) {
          update.local_authority = entry.result.admin_district;
        }
        updates.push(update);
        geocoded++;
      } else {
        failed++;
        console.warn(`  no match: ${row.postcode} (id=${row.id})`);
      }
    });

    for (const u of updates) {
      const patch = { lat: u.lat, lng: u.lng, geocode_source: u.source };
      if (u.local_authority) patch.local_authority = u.local_authority;
      const { error: updErr } = await db
        .from('prospects')
        .update(patch)
        .eq('id', u.id);
      if (updErr) console.error(`  update failed for ${u.id}:`, JSON.stringify(updErr));
    }

    console.log(`  batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(rows.length / BATCH_SIZE)}: ${updates.length} geocoded`);
    await sleep(150); // be polite to a free public service
  }

  console.log(`Done. Geocoded: ${geocoded} (${exact} on the exact building, the rest by postcode), failed: ${failed}`);
}

main().catch(e => { console.error(e); process.exit(1); });
