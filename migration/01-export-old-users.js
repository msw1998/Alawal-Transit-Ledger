// Step 1 — list every auth user on the OLD (Mumbai) project and save them to old-users.json.
// Run: node migration/01-export-old-users.js
require('dotenv').config({ path: __dirname + '/.env.migration' });
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');

const supabase = createClient(process.env.OLD_SUPABASE_URL, process.env.OLD_SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function main() {
  const users = [];
  let page = 1;
  const perPage = 200;
  for (;;) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < perPage) break;
    page++;
  }

  const out = users.map(u => ({
    id: u.id,
    email: u.email,
    user_metadata: u.user_metadata,
    app_metadata: u.app_metadata,
  }));

  fs.writeFileSync(path.join(__dirname, 'old-users.json'), JSON.stringify(out, null, 2));
  console.log(`Exported ${out.length} users -> migration/old-users.json`);
}

main().catch(e => { console.error(e); process.exit(1); });
