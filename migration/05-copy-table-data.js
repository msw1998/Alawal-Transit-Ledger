// Step 5 — copy all public-schema table data from the OLD project to the NEW one,
// remapping any auth.users id along the way (via id-mapping.json from step 2).
// No psql/pg_dump needed — uses the same @supabase/supabase-js client as the app.
//
// Rows that reference a user who hasn't been migrated yet (still pending an invite
// email) are skipped with a warning, not failed — re-run this script again later
// once those users go through; it's idempotent (upserts on primary key).
//
// Run: node migration/05-copy-table-data.js
require('dotenv').config({ path: __dirname + '/.env.migration' });
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');

const oldSb = createClient(process.env.OLD_SUPABASE_URL, process.env.OLD_SERVICE_KEY, { auth: { persistSession: false } });
const newSb = createClient(process.env.NEW_SUPABASE_URL, process.env.NEW_SERVICE_KEY, { auth: { persistSession: false } });

const mapping = JSON.parse(fs.readFileSync(path.join(__dirname, 'id-mapping.json'), 'utf8'));
const idMap = new Map(mapping.map(m => [m.oldId, m.newId]));

const BATCH_SIZE = 200;

// table -> { onConflict: primary key column(s), remapColumns: auth.users id columns, required: which of those must not end up null }
const TABLES = [
  { table: 'organizations',  onConflict: 'id',      remapColumns: ['owner_id'] },
  { table: 'vehicles',       onConflict: 'id' },
  { table: 'materials',      onConflict: 'id' },
  { table: 'drivers',        onConflict: 'name' },
  { table: 'org_members',    onConflict: 'id',      remapColumns: ['user_id', 'invited_by'], required: ['user_id'] },
  { table: 'entries',        onConflict: 'id' },
  { table: 'shared_expenses', onConflict: 'id',     remapColumns: ['created_by'] },
  { table: 'superadmins',    onConflict: 'user_id', remapColumns: ['user_id'], required: ['user_id'] },
];

async function copyTable({ table, onConflict, remapColumns = [], required = [] }) {
  const { data: rows, error } = await oldSb.from(table).select('*');
  if (error) throw new Error(`${table} select failed: ${error.message}`);
  if (!rows.length) { console.log(`${table}: 0 rows`); return; }

  let skipped = 0;
  const toInsert = [];
  for (const r of rows) {
    const row = { ...r };
    for (const col of remapColumns) {
      if (row[col] == null) continue;
      row[col] = idMap.has(row[col]) ? idMap.get(row[col]) : null;
    }
    if (required.some(col => row[col] == null)) {
      skipped++;
      continue;
    }
    toInsert.push(row);
  }

  for (let i = 0; i < toInsert.length; i += BATCH_SIZE) {
    const batch = toInsert.slice(i, i + BATCH_SIZE);
    const { error: upErr } = await newSb.from(table).upsert(batch, { onConflict });
    if (upErr) throw new Error(`${table} upsert failed: ${upErr.message}`);
  }

  console.log(`${table}: copied ${toInsert.length} row(s)${skipped ? `, skipped ${skipped} (user not migrated yet)` : ''}`);
}

async function main() {
  // Order matters: organizations first (everything references org_id).
  for (const t of TABLES) {
    await copyTable(t);
  }
  console.log('\nAll tables copied (skipped rows will come through once the pending invites succeed — just re-run this script).');
}

main().catch(e => { console.error(e); process.exit(1); });
