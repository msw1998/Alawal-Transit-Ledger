// Step 4 — copy every file in the org-logos bucket from the OLD project to the NEW one.
// Run: node migration/04-migrate-storage.js
require('dotenv').config({ path: __dirname + '/.env.migration' });
const { createClient } = require('@supabase/supabase-js');

const BUCKET = 'org-logos';
const oldSb = createClient(process.env.OLD_SUPABASE_URL, process.env.OLD_SERVICE_KEY);
const newSb = createClient(process.env.NEW_SUPABASE_URL, process.env.NEW_SERVICE_KEY);

async function listAllFiles(sb, prefix = '') {
  const { data, error } = await sb.storage.from(BUCKET).list(prefix, { limit: 1000 });
  if (error) throw error;
  let files = [];
  for (const item of data) {
    const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id === null) {
      files = files.concat(await listAllFiles(sb, fullPath)); // it's a folder — recurse
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

async function main() {
  const { error: bucketErr } = await newSb.storage.createBucket(BUCKET, { public: true });
  if (bucketErr && !/already exists/i.test(bucketErr.message)) throw bucketErr;

  const files = await listAllFiles(oldSb);
  console.log(`Found ${files.length} file(s) in ${BUCKET} on the old project.`);

  for (const filePath of files) {
    const { data: blob, error: dlErr } = await oldSb.storage.from(BUCKET).download(filePath);
    if (dlErr) { console.error(`download failed for ${filePath}:`, dlErr.message); continue; }
    const buffer = Buffer.from(await blob.arrayBuffer());
    const { error: upErr } = await newSb.storage.from(BUCKET).upload(filePath, buffer, {
      contentType: blob.type,
      upsert: true,
    });
    if (upErr) { console.error(`upload failed for ${filePath}:`, upErr.message); continue; }
    console.log(`Copied ${filePath}`);
  }

  console.log('\nStorage migration done.');
  console.log('Reminder: in the NEW project dashboard, set the org-logos bucket\'s RLS');
  console.log('policies to match the old one (SELECT/INSERT/UPDATE/DELETE for authenticated,');
  console.log("expression: bucket_id = 'org-logos') — createBucket() only sets public read.");
}

main().catch(e => { console.error(e); process.exit(1); });
