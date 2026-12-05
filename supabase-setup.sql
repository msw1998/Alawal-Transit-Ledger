-- ============================================================
-- AlAwal Ledger — Multi-tenant SaaS Schema
-- Run in: Supabase Dashboard → SQL Editor
-- ============================================================

-- ── Core entry tables (already exist — keep as-is) ──────────
CREATE TABLE IF NOT EXISTS entries (
  id          TEXT        PRIMARY KEY,
  date        DATE        NOT NULL,
  driver      TEXT        NOT NULL,
  data        JSONB       NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS drivers (
  name        TEXT        PRIMARY KEY,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ── Organizations (one per business) ────────────────────────
CREATE TABLE IF NOT EXISTS organizations (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT        NOT NULL,
  owner_id        UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  contact_name    TEXT        DEFAULT '',
  contact_email   TEXT        DEFAULT '',
  plan            TEXT        DEFAULT 'free',
  payment_status  TEXT        DEFAULT 'none',
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ── Org Members (role per user per org) ─────────────────────
CREATE TABLE IF NOT EXISTS org_members (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID        NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role        TEXT        NOT NULL CHECK (role IN ('admin', 'editor')),
  invited_by  UUID        REFERENCES auth.users(id),
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(org_id, user_id)
);

-- ── Superadmins (platform-level; add rows manually via SQL) ─
CREATE TABLE IF NOT EXISTS superadmins (
  user_id    UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Add org_id to existing tables ───────────────────────────
ALTER TABLE entries ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES organizations(id);
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES organizations(id);

-- Rename drivers PK so it's per-org (optional, run only if needed)
-- ALTER TABLE drivers DROP CONSTRAINT drivers_pkey;
-- ALTER TABLE drivers ADD PRIMARY KEY (name, org_id);

-- ── Indexes ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_entries_org_id ON entries(org_id);
CREATE INDEX IF NOT EXISTS idx_drivers_org_id ON drivers(org_id);
CREATE INDEX IF NOT EXISTS idx_org_members_user ON org_members(user_id);
CREATE INDEX IF NOT EXISTS idx_org_members_org  ON org_members(org_id);

-- ── Disable RLS on entries/drivers (access controlled in functions) ──
ALTER TABLE entries DISABLE ROW LEVEL SECURITY;
ALTER TABLE drivers DISABLE ROW LEVEL SECURITY;
-- organizations + org_members use service_role in functions (bypasses RLS)
ALTER TABLE organizations DISABLE ROW LEVEL SECURITY;
ALTER TABLE org_members    DISABLE ROW LEVEL SECURITY;
ALTER TABLE superadmins    DISABLE ROW LEVEL SECURITY;

-- ============================================================
-- AFTER your first signup, run this to attach your existing
-- entries to your new org. Replace <YOUR_ORG_ID> with the
-- UUID shown after you sign up (visible in superadmin page or
-- from: SELECT id FROM organizations LIMIT 1;)
-- ============================================================
-- UPDATE entries SET org_id = '<YOUR_ORG_ID>' WHERE org_id IS NULL;
-- UPDATE drivers SET org_id = '<YOUR_ORG_ID>' WHERE org_id IS NULL;

-- ============================================================
-- TO MOVE ALL ENTRIES FROM ONE ORG TO ANOTHER (future use)
-- Find both org IDs first:
--   SELECT id, name FROM organizations;
-- Then run:
-- UPDATE entries SET org_id = '<TARGET_ORG_ID>' WHERE org_id = '<SOURCE_ORG_ID>';
-- UPDATE drivers SET org_id = '<TARGET_ORG_ID>' WHERE org_id = '<SOURCE_ORG_ID>';
-- ============================================================

-- ============================================================
-- Organizations: extra business-info columns used by Settings
-- ============================================================
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS address  TEXT DEFAULT '';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS phone    TEXT DEFAULT '';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT '';

-- ============================================================
-- Vehicles (fleet per org) + Materials (trip autocomplete per org)
-- ============================================================
CREATE TABLE IF NOT EXISTS vehicles (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID        NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plate       TEXT        NOT NULL,
  name        TEXT        DEFAULT '',
  active      BOOLEAN     NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vehicles_org_id ON vehicles(org_id);
ALTER TABLE vehicles DISABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS materials (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID        NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT        NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_materials_org_id ON materials(org_id);
ALTER TABLE materials DISABLE ROW LEVEL SECURITY;

-- ============================================================
-- Investor role: read-only, scoped to specific vehicles
-- ============================================================
ALTER TABLE org_members DROP CONSTRAINT IF EXISTS org_members_role_check;
ALTER TABLE org_members ADD CONSTRAINT org_members_role_check CHECK (role IN ('admin', 'editor', 'investor'));
ALTER TABLE org_members ADD COLUMN IF NOT EXISTS allowed_vehicles UUID[] DEFAULT '{}';

-- ============================================================
-- Vehicle active/inactive flag + Company (shared) Expenses
-- Run in: Supabase Dashboard → SQL Editor
-- ============================================================

-- ── Vehicles: active flag (inactive vehicles are hidden from new
--    entries and excluded from shared-expense revenue splits) ──
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

-- ── Shared / company-wide expenses (rent, salaries, etc.) ───
-- Not tied to a trip or a single vehicle. Each one is split across
-- every vehicle that was ACTIVE at creation time, proportional to
-- that vehicle's trip income in the calendar month before the
-- expense's date. The split is snapshotted into `allocations` at
-- creation time so past records never change if later entries are edited.
CREATE TABLE IF NOT EXISTS shared_expenses (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         UUID        NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  date           DATE        NOT NULL,
  description    TEXT        NOT NULL,
  vendor         TEXT        DEFAULT '',
  amount         NUMERIC     NOT NULL,
  revenue_month  TEXT        NOT NULL,   -- e.g. '2026-10' — the month whose revenue was used to split this
  allocations    JSONB       NOT NULL,   -- [{ vehicleId, plate, name, revenue, pct, amount }, ...]
  created_by     UUID        REFERENCES auth.users(id),
  created_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shared_expenses_org  ON shared_expenses(org_id);
CREATE INDEX IF NOT EXISTS idx_shared_expenses_date ON shared_expenses(date);

-- Access controlled in netlify/functions/shared-expenses.js (service_role bypasses RLS)
ALTER TABLE shared_expenses DISABLE ROW LEVEL SECURITY;
