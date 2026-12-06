# RouteBook — Daily Ledger

**Product name:** RouteBook (always capital R and B — never "routeBook" or "routebook")
**Built by:** Peartech Solutions
**Client:** AlAwal Transit (internal use)
**Deployed on:** Netlify → `https://routebook.peartech.org`
**GitHub repo:** connected to Netlify for auto-deploy on push

---

## Project Overview

RouteBook is a multi-tenant daily ledger and invoice system for a trucking/freight business. Each day a driver goes on trips, the dispatcher enters:
- Trip income (amount charged to client), payment mode (cash / credit / partial)
- Per-trip expenses (diesel, toll, commission, etc.) with optional Cubic Feet pricing
- Company-level expenses, miscellaneous expenses, client payments, vendor payments, driver cash transfers

The app calculates daily profit/loss, tracks driver cash balance, and generates professional invoices.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Single-file HTML pages with Tailwind CSS (CDN), Chart.js, SheetJS |
| Auth | Supabase Auth (email+password, JWT) |
| Database | Supabase Postgres |
| Storage | Supabase Storage (bucket: `org-logos`) |
| Backend | Netlify Functions (Node.js serverless, `netlify/functions/`) |
| Hosting | Netlify (static + functions, auto-deploy from GitHub) |
| Build | `npm install` only — no bundler |

### CDN scripts in use (index.html)
- `https://cdn.tailwindcss.com`
- `https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js`
- `https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js`

### CDN scripts in use (invoice.html)
- `https://cdn.tailwindcss.com`
- `https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js`
- `https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js`

> **No `@supabase/supabase-js` in the browser, anywhere.** Some mobile carriers block the
> `supabase.co` domain outright (confirmed on AlAwal Transit's network — region makes no
> difference, the whole domain is blocked). Every page used to call `_sb.auth.*` /
> `_sb.storage.*` directly from the browser; all of that is now proxied through
> `netlify/functions/auth.js` (login, signup, password reset/change, session refresh) and
> `org-auth.js`'s `upload-logo` action (logo storage upload) instead — the browser only ever
> talks to `routebook.peartech.org` (Netlify), never to `supabase.co` directly. Do not
> reintroduce `window.supabase.createClient(...)` or the CDN script in any page; it will
> silently break for anyone on a carrier that blocks that domain.

---

## File Structure

```
/
├── landing.html        # Public marketing/landing page (served at /)
├── index.html          # Main app (daily ledger, dashboard, entry form) — served at /dashboard
├── login.html          # Sign in page — served at /login
├── signup.html         # Create account + org setup — served at /signup
├── settings.html       # Admin-only: business info, logo upload, team management — /settings
├── invoice.html        # Invoice generator with clean PDF export — /invoice
├── superadmin.html     # Platform superadmin panel — /superadmin
├── email.html          # Password reset email template
├── AlawalTransit Logo.png  # Default logo (used before org logo is set)
├── netlify.toml        # Netlify build config + clean URL redirects
├── CLAUDE.md           # This file
├── .env.example        # Template for new project setup
└── netlify/functions/
    ├── config.js            # Returns SUPABASE_URL + SUPABASE_ANON_KEY (unused by the frontend now — kept for reference)
    ├── auth.js               # Proxies ALL browser→Supabase-Auth calls (login, signup, refresh, password reset/change) — see Auth Model
    ├── entries.js           # CRUD for daily ledger entries (scoped to org; filters by vehicle for investor role)
    ├── drivers.js           # CRUD for driver list (scoped to org)
    ├── vehicles.js          # CRUD + active/inactive toggle for the vehicle fleet (scoped to org)
    ├── materials.js         # CRUD for material list used as trip autocomplete (scoped to org)
    ├── shared-expenses.js   # Company-wide overhead expenses, auto-split across active vehicles
    ├── org-auth.js          # Auth, org management, team/member management
    └── superadmin-api.js    # Superadmin-only operations
```

---

## URL Routing (Clean URLs)

All routes use Netlify `status = 200` rewrites — the browser URL stays clean, no `.html` visible.

| URL | Serves | Auth behaviour |
|---|---|---|
| `/` | `landing.html` | Public — no auth check (`force = true` overrides `index.html`) |
| `/login` | `login.html` | If already logged in → redirects to `/dashboard` |
| `/dashboard` | `index.html` | If not logged in → redirects to `/login` |
| `/signup` | `signup.html` | Public |
| `/settings` | `settings.html` | If not logged in → `/login`; if editor role → access denied |
| `/invoice` | `invoice.html` | If not logged in → `/login` |
| `/superadmin` | `superadmin.html` | If not logged in → `/login` |

### Important: `force = true` on root redirect
`index.html` physically exists in the root folder, so Netlify would serve it at `/` by default (overriding the redirect rule). The `force = true` on the `/` redirect rule makes Netlify serve `landing.html` instead.

```toml
[[redirects]]
  from = "/"
  to   = "/landing.html"
  status = 200
  force  = true
```

### All navigation in JS/HTML uses clean URLs
Every `window.location.href` and `href` attribute throughout all pages uses `/login`, `/dashboard`, `/settings`, `/invoice`, `/signup`, `/superadmin` — never the `.html` versions.

---

## Netlify Environment Variables (required)

Set in Netlify Dashboard → Site settings → Environment variables:

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_KEY` | Supabase `service_role` key (server-side only, never exposed to browser) |
| `SUPABASE_ANON_KEY` | Supabase `anon` key (safe to expose — returned by config.js) |
| `SITE_URL` | Full site URL e.g. `https://routebook.peartech.org` (used for invite redirect) |

For local dev with Netlify CLI: put these in a `.env` file (gitignored). See `.env.example`.

---

## Supabase Configuration

### Database Tables

**`organizations`**
```sql
id          uuid primary key
name        text
owner_id    uuid
contact_email text
contact_name  text
address     text default ''
phone       text default ''
logo_url    text default ''
```
> If columns missing: `ALTER TABLE organizations ADD COLUMN IF NOT EXISTS address TEXT DEFAULT ''; ALTER TABLE organizations ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT ''; ALTER TABLE organizations ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT '';`

**`org_members`** — `id, org_id, user_id, role ('admin'|'editor'|'investor'), invited_by, allowed_vehicles (uuid[], investor-only — vehicle IDs they're scoped to), created_at`

**`entries`** — `id, org_id, date, driver, data (jsonb), created_at, updated_at`

**`drivers`** — `id, org_id, name, created_at`

**`vehicles`** — `id, org_id, plate, name, active (bool, default true), created_at`
> Inactive vehicles are excluded from the new-entry vehicle picker and from shared-expense revenue splits, but keep all their historical entries/ledgers.

**`materials`** — `id, org_id, name, created_at` — autocomplete list for trip material field

**`shared_expenses`** — `id, org_id, date, description, vendor, amount, revenue_month (text, e.g. '2026-10'), allocations (jsonb — `[{vehicleId, plate, name, revenue, pct, amount}]`), created_by, created_at`
> Company-wide overhead (rent, salaries, etc.) not tied to a trip or vehicle. Split across every vehicle **active at creation time**, proportional to that vehicle's trip income in the calendar month before the expense's date. The split is computed server-side and snapshotted into `allocations` — it never recalculates even if those old entries are later edited. See `netlify/functions/shared-expenses.js`.

**`superadmins`** — `user_id (pk)`

> Schema source of truth: `supabase-setup.sql` (run its statements, including later `ALTER TABLE`/`CREATE TABLE IF NOT EXISTS` sections, in the Supabase SQL Editor).

### Supabase Storage
- Bucket: `org-logos` (Public)
- Policy expression: `bucket_id = 'org-logos'` — SELECT/INSERT/UPDATE/DELETE for `authenticated`

### Supabase Auth — Redirect URLs
In Supabase Dashboard → Authentication → URL Configuration → Redirect URLs, add:
- `https://routebook.peartech.org/login` ← needed for password reset emails

---

## Auth Model

- Email+password via Supabase Auth — but the browser never talks to Supabase directly.
  All auth operations go through `netlify/functions/auth.js`:
  - `POST auth?action=login` — `{ email, password }` → session (auto-appends `@routebook.internal` for plain usernames)
  - `POST auth?action=refresh` — `{ refreshToken }` → new session (used on a 401 instead of a token idle-timeout)
  - `POST auth?action=signup` — `{ email, password }` → session (new business owner, signup.html step 1)
  - `POST auth?action=request-reset` — `{ email, redirectTo }` → sends the reset email
  - `POST auth?action=set-password` — `{ accessToken, newPassword }` → verifies the recovery/invite link's token server-side, sets the password via the admin API, signs in fresh, returns a session. Used by both the password-reset flow (login.html) and invite acceptance (signup.html)
  - `POST auth?action=update-password` — `{ newPassword }` (needs `Authorization: Bearer`) → self-service password change from Settings
  - Logo upload is similarly proxied via `org-auth?action=upload-logo` (base64 data URL in, public URL out) instead of the browser calling Supabase Storage directly.
  - A session (`{ access_token, refresh_token, expires_at, user: { id, email } }`) is stored client-side in `localStorage` under `rb_session`; every page's `apiFetch` sends `access_token` as the bearer token and calls `auth?action=refresh` on a 401 instead of relying on `@supabase/supabase-js`'s own refresh (which would call `supabase.co` directly from the browser).
  - **Why:** some mobile carriers block the `supabase.co` domain outright (observed on AlAwal Transit's network, independent of Supabase project region) — so nothing in the browser may call it, ever.
- **Username logins**: plain usernames (no `@`) stored as `username@routebook.internal`. Both `auth.js`'s `login` action and team management auto-append `@routebook.internal` when no `@` is present.
- Multi-tenant: active org tracked in `localStorage` as `activeOrg_${userId}`
- JWT sent as `Authorization: Bearer <token>` on every API call
- Active org sent as `X-Org-Id: <orgId>` header
- Roles:
  - `admin` — full access
  - `editor` — can create/edit entries and Company Expenses, but no P&L visibility (admin-only tabs hidden via `.admin-only-tab`; KPI/chart/daily-breakdown sections hidden in Monthly Dashboard)
  - `investor` — read-only, scoped to `org_members.allowed_vehicles`; no entry form or Company Expenses tab (`[data-view="entry"|"shared"]` hidden in `applyRoleUI()`). `entries.js` and `shared-expenses.js` filter their GET responses server-side to this investor's assigned vehicles only.

---

## Frontend Architecture (index.html / dashboard)

Key globals:
```javascript
let _jwtToken, _refreshToken, currentUser, currentRole, currentOrg, activeOrgId, allOrgs
let appData = { entries: [], drivers: [], vehicles: [], materials: [], sharedExpenses: [] }
let FS = null  // current form state
```

### Key Functions

| Function | Purpose |
|---|---|
| `initAuth()` | Load config, check session, fetch profile, redirect if needed |
| `applyRoleUI(isSuperAdmin)` | Set org name, avatar, nav logo (`#nav-logo`), hide admin-only tabs, hide entry/Company-Expenses views for investor |
| `apiFetch(path, opts)` | Fetch wrapper — auto-adds JWT + X-Org-Id headers |
| `renderForm()` | Render daily entry form from `FS` state (vehicle dropdown filtered to `active !== false`) |
| `readDOM()` | Read form DOM back into `FS` — call before any `FS` mutation |
| `calc(entry)` | Pure function: compute all totals from entry object |
| `renderDaily()` | Daily view — list of past entries |
| `renderMonthly()` / `buildMonthly(month)` | Monthly dashboard with Chart.js charts; folds this month's `shared_expenses` allocations (for the vehicle filter in scope) into `tot.exp`/`tot.prof`, and renders a "Company Overhead" breakdown card |
| `renderShared()` | Company Expenses tab — add-expense form + history with per-vehicle split breakdown |
| `addSharedExpense()` / `deleteSharedExpense(id)` | Create (server computes the revenue-based split) / delete (admin-only) a shared expense |
| `updateSummary()` | Re-runs calc(), updates live summary |
| `showView(name)` | Switch between 'entry', 'daily', 'monthly', 'shared' |
| `toggleIncCF(ti)` | Toggle CF mode on trip income field |
| `incCfSync(ti)` | Live-update income from CF qty × rate |
| `toggleCF(ti,ei)` | Toggle CF mode on expense field |
| `cfSync(ti,ei)` | Live-update expense amount from CF qty × rate |

### Entry Data Format (stored as JSON in `entries.data`)

```json
{
  "date": "2026-04-18",
  "driver": "Nazir",
  "prevCash": 5000,
  "advance": 0,
  "notes": "",
  "trips": [{
    "dest": "Sohrab Goth",
    "cust": "Abdul Rahim",
    "income": 15000,
    "incCfMode": false, "incCfQty": 0, "incCfRate": 0,
    "pm": "cash",
    "cashAmt": 0,
    "exp": [{
      "desc": "Jhampir Dhakka Loading", "amt": 500,
      "mode": "cash", "vendor": "",
      "cfMode": false, "cfQty": 0, "cfRate": 0
    }]
  }],
  "misc": [{ "desc": "Office Expense", "amt": 200 }],
  "coexp": [{ "desc": "Vehicle Repair", "qty": 0, "rate": 0, "amt": 1500 }],
  "clientPayments": [{ "client": "Rahim", "desc": "Payment received", "amount": 10000, "mode": "cash" }],
  "vendorPayments": [{ "vendor": "Pump Station", "amount": 5000, "mode": "cash" }],
  "driverTransfers": [{ "toDriver": "Sheer Haider", "amt": 2000 }],
  "diesel": [
    { "type": "cash_fill",   "vendor": "City Pump", "qty": 50, "rate": 280, "amt": 14000, "paidBy": "driver" },
    { "type": "credit_fill", "vendor": "City Pump", "qty": 30, "rate": 280, "amt": 8400,  "paidBy": "driver" },
    { "type": "payment",     "vendor": "City Pump", "qty": 0,  "rate": 0,   "amt": 8400,  "paidBy": "driver" }
  ]
}
```

### CF (Cubic Feet) Calculator Pattern
- **Expense**: `cfMode, cfQty, cfRate` on each expense. Toggled by `toggleCF(ti, ei)`.
- **Income**: `incCfMode, incCfQty, incCfRate` on each trip. Toggled by `toggleIncCF(ti)`.
- When CF active: amount = qty × rate, auto-calculated and written to amount field.
- `readDOM()` reads CF wrap div visibility to detect mode and overwrites amt/income.

### Org Logo in Navbar
`<img id="nav-logo" src="AlawalTransit Logo.png">` — `applyRoleUI` sets `nav-logo.src = currentOrg.logo_url` when available.

### Admin-Only UI
```javascript
document.querySelectorAll('.admin-only-tab').forEach(el => el.classList.add('hidden'));
```
Applied in `applyRoleUI()` for editor role.

### localStorage Keys
- `alawal_cache_<orgId>` — cached appData for offline use
- `activeOrg_<userId>` — last selected org ID
- `rb_session` — `{ access_token, refresh_token, expires_at, user: { id, email } }`, set by `auth.js`'s login/signup/refresh/set-password responses; read by every page's `apiFetch` instead of `@supabase/supabase-js`

---

## Netlify Functions API

All functions (except `auth.js`'s public actions) verify `Authorization: Bearer <JWT>` + `X-Org-Id` header.

### `auth.js` — POST `/.netlify/functions/auth?action=<action>`
Proxies every browser→Supabase-Auth call (see Auth Model above for why: `supabase.co` is blocked on some mobile carriers). Public except `update-password`.
- `login` — `{ email, password }` → session
- `refresh` — `{ refreshToken }` → session
- `signup` — `{ email, password }` → session
- `request-reset` — `{ email, redirectTo }` → `{ ok: true }`, sends reset email
- `set-password` — `{ accessToken, newPassword }` → session (recovery/invite link → password)
- `update-password` — `{ newPassword }`, requires Bearer JWT → `{ ok: true }`

### `config.js` — GET `/.netlify/functions/config`
Returns `{ supabaseUrl, supabaseAnonKey }`. No auth required. Not called by any page anymore (kept for reference/future use) — see Auth Model.

### `entries.js` — `/.netlify/functions/entries`
- `GET` — list all entries for the org
- `POST` — create/update entry (`{ id?, data }`)
- `DELETE` — delete entry (`?id=<uuid>`)

### `drivers.js` — `/.netlify/functions/drivers`
- `GET` — list driver names
- `POST` — create driver (`{ name }`)
- `DELETE` — delete driver (`?id=<uuid>`)

### `vehicles.js` — `/.netlify/functions/vehicles`
- `GET` — list vehicles `{ id, plate, name, active }` for the org
- `POST` — create vehicle (`{ plate, name }`)
- `PATCH` — admin-only; toggle active flag (`?id=<uuid>`, body `{ active }`)
- `DELETE` — hard-delete (`?id=<uuid>`); existing entries referencing the plate are unaffected

### `materials.js` — `/.netlify/functions/materials`
- `GET` — list `{ id, name }` for the org
- `POST` — create material (`{ name }`)
- `DELETE` — delete (`?id=<uuid>`)

### `shared-expenses.js` — `/.netlify/functions/shared-expenses`
- `GET` — list shared expenses for the org, newest first. Investor role gets each expense's `allocations` filtered down to their own `allowed_vehicles` only (records with none are dropped entirely).
- `POST` — create `{ date, description, vendor?, amount }` (blocked for investor). Server fetches vehicles with `active = true`, sums each one's trip income from entries in the calendar month before `date`, and splits `amount` proportional to that revenue (equal split if no vehicle had revenue). Returns the inserted row including the computed `allocations`.
- `DELETE` — admin-only (`?id=<uuid>`)

### `org-auth.js` — `/.netlify/functions/org-auth?action=<action>`

| Action | Method | Auth | Description |
|---|---|---|---|
| `profile` | GET | any member | Returns `{ org, role, isSuperAdmin, allOrgs, allowedVehicles }` |
| `create-org` | POST | authenticated | Creates org + admin membership (signup flow) |
| `members` | GET | admin | Lists all members with emails + `allowed_vehicles` |
| `invite` | POST | admin | Sends invite email, adds membership (`{ email, role, allowedVehicles? }`) |
| `remove-member` | DELETE | admin | Removes member (cannot remove self) |
| `create-account` | POST | admin | Creates account directly `{ email/username, password, role, allowedVehicles? }`. Auto-appends `@routebook.internal` to plain usernames. |
| `update-member-vehicles` | POST | admin | Updates an investor's `allowed_vehicles` (`{ memberId, allowedVehicles }`) |
| `update-org` | POST | admin | Updates `{ name, address, phone, logoUrl }` |
| `upload-logo` | POST | admin | `{ dataUrl, ext }` (base64 image, max 2MB) → `{ publicUrl }`. Proxies the Storage upload server-side so the browser never calls Supabase Storage directly |

---

## Landing Page (landing.html — served at `/`)

- Public marketing page, no auth check
- SEO optimised: meta title, description, Open Graph, Twitter Card, JSON-LD `SoftwareApplication` schema, `FAQPage` schema
- Target keywords: freight dispatch software, trucking ledger, transport bookkeeping, freight dispatcher tool, transport business software Pakistan, cubic feet pricing, truck expense tracker, freight invoice generator
- Sections: Navbar → Hero → Stats bar → Who It's For → Features grid → How It Works → Feature deep-dive (expenses + invoice) → CTA → FAQ → Footer
- All CTA buttons link to `/login`
- `force = true` in `netlify.toml` is required for this page to serve at `/`

---

## Invoice Generator (invoice.html — served at `/invoice`)

- Requires business `address` and `phone` set in Settings (prompts otherwise)
- BOM table: description, qty, unit, rate → auto-calculates amount
- Supports tax %
- PDF export via html2canvas + jsPDF (scale 2×, A4, no browser chrome)
- File saved as `{invoiceNumber}.pdf`
- Footer: "Invoice generated using RouteBook by Peartech Solutions"

---

## Settings Page (settings.html — served at `/settings`)

- Admin-only (redirects to `/login` if no session, shows error if editor)
- Business info: name, address, phone, logo upload
- Logo upload: file → Supabase Storage `org-logos` → public URL → `organizations.logo_url`
- Team management: Invite via Email tab + Create Account tab; selecting role `investor` reveals a vehicle checkbox picker (`toggleInviteVehiclePicker` / `toggleCreateVehiclePicker`) that sets `allowed_vehicles`; existing investors can have theirs edited via the "Edit Vehicles" modal (`openInvestorModal` → `saveInvestorVehicles()`)
- Vehicles tab: add/remove + `toggleVehicleActive(id, makeActive)` (Deactivate/Reactivate button, calls `vehicles.js` PATCH)
- Materials tab: simple add/remove list used as trip autocomplete
- `saveBizSettings()` calls `org-auth?action=update-org`

---

## Company Expenses (index.html — "Company Expenses" tab / `view-shared`)

- Visible to admin + editor (hidden for investor, same pattern as the entry tab)
- For overhead that isn't tied to a trip or a single vehicle — rent, salaries, insurance, etc.
- Add form: date, description, vendor (optional), amount → `addSharedExpense()` → `POST /shared-expenses`
- The backend computes the per-vehicle split (active vehicles only, proportional to that vehicle's trip income in the prior calendar month) and returns it as `allocations`; the split is a permanent snapshot, not recalculated later
- History list (`renderShared()`/`sharedExpenseCard()`) shows every past shared expense with an expandable per-vehicle breakdown (plate, revenue used, share %, allocated amount) for transparency; admin can delete (`deleteSharedExpense()`)
- Monthly Dashboard (`buildMonthly()`) adds the selected month/vehicle-filter's allocated share into the KPI expense/profit totals and shows its own "🏢 Company Overhead" breakdown card
- Excel export (`exportData()`) includes a "Company Expenses" sheet, one row per vehicle per expense

---

## Known Patterns / Conventions

1. **No build step** — vanilla JS only, CDN scripts, no TypeScript, no bundler
2. **Inline HTML generation** — `renderForm()`, `renderDaily()`, `renderMonthly()` use template literals → `innerHTML`
3. **`esc(str)`** — always escape user input before inserting into HTML templates
4. **`readDOM()` before mutations** — always call before modifying `FS.trips` etc.
5. **`INP` / `INPS` constants** — Tailwind input class strings. `INP` = `w-full border rounded-lg px-3 py-2.5 text-sm mt-1 ...`, `INPS` = same without `mt-1 w-full`
6. **Per-org data isolation** — every DB query filters by `org_id`; `X-Org-Id` header sets active org
7. **Urdu/RTL** — `body.lang-ur` class toggles Noto Nastaliq Urdu font; `t('key')` for translations
8. **`@routebook.internal` domain** — fake email domain for username-only accounts

---

## Critical Constraints

**NEVER push or commit directly** — user deploys via GitHub → Netlify auto-deploy pipeline.
