// Step 2 — recreate every user on the NEW (Singapore) project.
// We can't carry over the old password hash through the public API, so:
//   - real-email accounts get inviteUserByEmail() -> Supabase emails them a "set your
//     password" link (redirects to /login per SITE_URL).
//   - username accounts (name@routebook.internal, per the app's fake-email convention)
//     have no real inbox, so we createUser() with a generated temp password instead —
//     the admin relays that temp password to the driver/user directly, same as the
//     existing "Create Account" flow in Settings already does today.
// Writes id-mapping.json: { email, oldId, newId } for every user, plus the temp
// password for @routebook.internal accounts. DELETE this file once everyone has
// logged in and (for username accounts) changed their password.
// Safe to re-run: already-mapped emails (from a prior run's id-mapping.json) are
// skipped, so retrying after a rate limit only processes what's still missing.
// Run: node migration/02-invite-new-users.js
require('dotenv').config({ path: __dirname + '/.env.migration' });
const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const supabase = createClient(process.env.NEW_SUPABASE_URL, process.env.NEW_SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function tempPassword() {
  return crypto.randomBytes(9).toString('base64').replace(/[+/=]/g, 'x'); // 12 chars, no symbols
}

async function main() {
  const oldUsers = JSON.parse(fs.readFileSync(path.join(__dirname, 'old-users.json'), 'utf8'));
  const siteUrl = process.env.SITE_URL || 'https://routebook.peartech.org';
  const mappingPath = path.join(__dirname, 'id-mapping.json');
  const mapping = fs.existsSync(mappingPath) ? JSON.parse(fs.readFileSync(mappingPath, 'utf8')) : [];
  const alreadyDone = new Set(mapping.map(m => m.email));

  for (const u of oldUsers) {
    if (alreadyDone.has(u.email)) { console.log(`Skipping ${u.email} (already mapped)`); continue; }
    const isFakeEmail = u.email.endsWith('@routebook.internal');

    if (isFakeEmail) {
      const tempPw = tempPassword();
      const { data, error } = await supabase.auth.admin.createUser({
        email: u.email,
        password: tempPw,
        email_confirm: true,
        user_metadata: u.user_metadata || {},
        app_metadata: u.app_metadata || {},
      });
      if (error) { console.error(`FAILED (create) for ${u.email}:`, error.message); continue; }
      mapping.push({ email: u.email, oldId: u.id, newId: data.user.id, tempPassword: tempPw });
      console.log(`Created ${u.email}: ${u.id} -> ${data.user.id} (temp password generated)`);
    } else {
      const { data, error } = await supabase.auth.admin.inviteUserByEmail(u.email, {
        redirectTo: `${siteUrl}/login`,
        data: u.user_metadata || {},
      });
      if (error) { console.error(`FAILED (invite) for ${u.email}:`, error.message); continue; }
      mapping.push({ email: u.email, oldId: u.id, newId: data.user.id });
      console.log(`Invited ${u.email}: ${u.id} -> ${data.user.id}`);
    }
  }

  fs.writeFileSync(path.join(__dirname, 'id-mapping.json'), JSON.stringify(mapping, null, 2));
  console.log(`\nDone. ${mapping.length}/${oldUsers.length} users created on the new project.`);
  console.log('Real-email accounts: tell them to check inbox/spam for the "set your password" email.');
  console.log('Username (@routebook.internal) accounts: relay the generated temp password from id-mapping.json directly.');
}

main().catch(e => { console.error(e); process.exit(1); });
