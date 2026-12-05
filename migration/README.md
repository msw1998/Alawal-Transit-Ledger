# Region migration — Mumbai (ap-south-1) → Singapore (ap-southeast-1)

Why: your current Supabase project is hosted in Mumbai, which some Pakistani mobile
carriers block on 4G (confirmed: `https://utlghylthznymgljnzjy.supabase.co` doesn't
load over 4G but your own domain does). Supabase can't change an existing project's
region, so this moves everything to a new project in Singapore instead.

Scripts here never touch the OLD project destructively — they only read from it. You
can re-run any step safely. **Do not delete/pause the old project until the whole
checklist below is confirmed working.**

## 0. Prerequisites

- Node.js and this repo's `npm install` already done (uses `@supabase/supabase-js` +
  `dotenv`, both already in `package.json`).
- `psql` available on PATH (ships with [PostgreSQL](https://www.postgresql.org/download/windows/),
  or install just the client tools / use the one bundled with pgAdmin).
- Your OLD project's service role key (Project Settings → API) and DB connection
  string (Project Settings → Database → Connection string → URI, **not** the pooler one).

## 1. Create the new project

Supabase dashboard → New project → region **Singapore (ap-southeast-1)**. Note down
its Project URL, `anon` key, `service_role` key, and DB connection string.

## 2. Recreate the schema

In the new project's SQL Editor, run the entire [`supabase-setup.sql`](../supabase-setup.sql)
top to bottom (all sections, including the later `ALTER TABLE`/`CREATE TABLE IF NOT
EXISTS` additions). This creates all tables empty — no data yet.

## 3. Fill in credentials

```powershell
Copy-Item migration\.env.migration.example migration\.env.migration
```

Edit `migration/.env.migration` with the old and new project URLs + service role keys.
This file is gitignored — never commit it.

## 4. Migrate auth users (preserves ids via a mapping, not via raw auth-table dumping)

```powershell
node migration/01-export-old-users.js
node migration/02-invite-new-users.js
```

This creates every user on the new project. Real-email accounts receive a "set your
password" email (redirects to `/login`). Username (`@routebook.internal`) accounts get
a generated temp password written to `migration/id-mapping.json` — relay those
directly to the driver/staff member, same as today's "Create Account" flow.

Because we can't copy password hashes through the public API, **every user must set/get
a new password once** — either via the invite email or the temp password you hand them.

## 5. Migrate table data (public schema only — ids inside it get fixed in the next step)

```powershell
pg_dump "<OLD_DB_CONNECTION_STRING>" --schema=public --data-only --disable-triggers -f migration\public-data.sql
psql "<NEW_DB_CONNECTION_STRING>" -f migration\public-data.sql
```

This copies `organizations`, `org_members`, `entries`, `drivers`, `vehicles`,
`materials`, `shared_expenses`, `superadmins` as they stand today. The rows still
reference the OLD project's user ids at this point — fixed next.

## 6. Repoint user ids to the new project

```powershell
node migration/03-generate-remap-sql.js
psql "<NEW_DB_CONNECTION_STRING>" -f migration\remap-ids.sql
```

## 7. Migrate the logo storage bucket

```powershell
node migration/04-migrate-storage.js
```

Then in the new project's dashboard, set the `org-logos` bucket's policies to match
the old one (Public bucket; SELECT/INSERT/UPDATE/DELETE for `authenticated`, policy
expression `bucket_id = 'org-logos'`) — the script only creates the bucket as public-read.

## 8. Point the app at the new project

In Netlify → Site settings → Environment variables, update:

- `SUPABASE_URL` → new project URL
- `SUPABASE_KEY` → new project's `service_role` key
- `SUPABASE_ANON_KEY` → new project's `anon` key

Redeploy (push a trivial commit or trigger a manual deploy).

In the new project's dashboard → Authentication → URL Configuration → Redirect URLs,
add `https://routebook.peartech.org/login`.

## 9. Test before cutting over fully

- [ ] Login works for a real-email admin account (after setting password via invite link)
- [ ] Login works for a username (`@routebook.internal`) account (with the temp password)
- [ ] Dashboard loads entries/vehicles/drivers/materials/shared expenses for each org
- [ ] Org logo displays correctly (storage migration worked)
- [ ] Creating a new entry, vehicle, shared expense all work
- [ ] Settings → Team management shows the right members or each org
- [ ] Test specifically **on 4G** — this is the whole point

## 10. Cleanup

Once everything's confirmed working for a few days:

- Delete `migration/old-users.json`, `migration/id-mapping.json`, `migration/public-data.sql`,
  `migration/remap-ids.sql`, and `migration/.env.migration` (all gitignored, but delete
  them anyway — `id-mapping.json` contains plaintext temp passwords).
- Pause or delete the old (Mumbai) Supabase project.
