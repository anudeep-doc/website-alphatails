import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(import.meta.dirname, "..");
const PG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "alphatails-pg-"));
const PORT = 55439;

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}

function psql(sql, { role = null, expectFail = false } = {}) {
  const fullSql = role ? `SET ROLE ${role};\n${sql}` : sql;
  try {
    const out = run("psql", [
      "-h", "127.0.0.1",
      "-p", String(PORT),
      "-U", "postgres",
      "-d", "postgres",
      "-v", "ON_ERROR_STOP=1",
      "-Atc", fullSql
    ]);
    if (expectFail) {
      throw new Error(`Expected SQL to fail but it succeeded: ${sql}`);
    }
    return out.trim();
  } catch (err) {
    if (expectFail) {
      return err.stderr || err.message;
    }
    throw err;
  }
}

const USE_EXISTING_PG = process.env.USE_EXISTING_PG === "1";

try {
  if (!USE_EXISTING_PG) {
    console.log("Initializing ephemeral PostgreSQL cluster for migration & RLS tests...");
    run("initdb", ["-D", PG_DIR, "-U", "postgres", "-A", "trust"]);
    run("pg_ctl", [
      "-D", PG_DIR,
      "-o", `-p ${PORT} -k ${PG_DIR} -h 127.0.0.1`,
      "-l", path.join(PG_DIR, "pg.log"),
      "start"
    ]);
  } else {
    console.log(`Connecting to existing PostgreSQL on 127.0.0.1:${PORT}...`);
  }

  // Bootstrap minimal Supabase auth schema + tables needed for migrations 01, 03, 05
  psql(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE SQL STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT LANGUAGE SQL STABLE AS $$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'authenticated');
    $$;

    CREATE TABLE IF NOT EXISTS public.clinic_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.customer_profiles (
      id UUID PRIMARY KEY,
      full_name TEXT NOT NULL DEFAULT 'Pet Parent',
      phone TEXT,
      email TEXT,
      role TEXT DEFAULT 'customer',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "profiles_select_policy" ON public.customer_profiles;
    CREATE POLICY "profiles_select_policy" ON public.customer_profiles FOR SELECT
      USING (id = (SELECT auth.uid()) OR (SELECT auth.role()) = 'service_role');

    CREATE TABLE IF NOT EXISTS public.bookings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID,
      booking_ref TEXT NOT NULL UNIQUE,
      owner_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      pet_name TEXT DEFAULT 'Pet' NOT NULL,
      service_type TEXT NOT NULL,
      appointment_date DATE NOT NULL,
      appointment_time TEXT NOT NULL,
      notes TEXT,
      status TEXT DEFAULT 'Pending' NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
    );

    CREATE TABLE IF NOT EXISTS public.shop_orders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      order_ref TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      total_amount NUMERIC(10, 2) NOT NULL DEFAULT 100,
      payment_status TEXT DEFAULT 'Pending' NOT NULL,
      order_status TEXT DEFAULT 'Pending Payment' NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
    );
  `);

  const m01 = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261205000300_shop_orders_columns.sql"), "utf8");
  const m03 = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261205000400_bookings_columns.sql"), "utf8");
  const m05 = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261205000700_lock_customer_profiles_role.sql"), "utf8");
  const m08 = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261205000800_lock_customer_profiles_phone.sql"), "utf8");

  // 1. Apply migrations twice to verify idempotency (Item 6)
  psql(m01);
  psql(m01);
  psql(m03);
  psql(m03);
  psql(m05);
  psql(m05);
  psql(m08);
  psql(m08);
  console.log("  ✓ Migrations 01, 03, and 05 are idempotent (applied twice cleanly)");

  // 2. Verify prevent_customer_role_escalation() is SECURITY INVOKER (prosecdef = false)
  const secdef = psql(`
    SELECT prosecdef FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'prevent_customer_role_escalation';
  `);
  assert.equal(secdef, "f", "prevent_customer_role_escalation() must be SECURITY INVOKER (prosecdef = false)");
  console.log("  ✓ prevent_customer_role_escalation() is SECURITY INVOKER");

  // 3. Test with a non-privileged role (Item 2)
  psql(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_authenticated') THEN
        CREATE ROLE app_authenticated NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT LOGIN;
      END IF;
    END $$;
    GRANT USAGE ON SCHEMA public, auth TO app_authenticated;
    GRANT SELECT, INSERT, UPDATE ON public.customer_profiles TO app_authenticated;
  `);

  const userId = "11111111-1111-1111-1111-111111111111";

  // Non-privileged role trying to insert role='admin' must fail
  const insertAdminErr = psql(
    `SELECT set_config('request.jwt.claim.sub', '${userId}', true);
     SELECT set_config('request.jwt.claim.role', 'authenticated', true);
     INSERT INTO public.customer_profiles (id, full_name, role) VALUES ('${userId}', 'Attacker', 'admin');`,
    { role: "app_authenticated", expectFail: true }
  );
  assert.match(insertAdminErr, /Cannot set non-customer role|row-level security/i);
  console.log("  ✓ Non-privileged role blocked from inserting role='admin'");

  // Non-privileged role inserting role='customer' succeeds
  psql(
    `SELECT set_config('request.jwt.claim.sub', '${userId}', true);
     SELECT set_config('request.jwt.claim.role', 'authenticated', true);
     INSERT INTO public.customer_profiles (id, full_name, role) VALUES ('${userId}', 'Legit User', 'customer');`,
    { role: "app_authenticated" }
  );

  // Non-privileged role trying to escalate own role to 'admin' must fail
  const updateRoleErr = psql(
    `SELECT set_config('request.jwt.claim.sub', '${userId}', true);
     SELECT set_config('request.jwt.claim.role', 'authenticated', true);
     UPDATE public.customer_profiles SET role = 'admin' WHERE id = '${userId}';`,
    { role: "app_authenticated", expectFail: true }
  );
  assert.match(updateRoleErr, /Cannot modify account role|row-level security/i);
  console.log("  ✓ Non-privileged role blocked from escalating role to 'admin' on UPDATE");

  // Non-privileged role updating full_name succeeds
  psql(
    `SELECT set_config('request.jwt.claim.sub', '${userId}', true);
     SELECT set_config('request.jwt.claim.role', 'authenticated', true);
     UPDATE public.customer_profiles SET full_name = 'Legit Updated' WHERE id = '${userId}';`,
    { role: "app_authenticated" }
  );
  console.log("  ✓ Non-privileged role can update allowed profile fields");

  // 4. Test boarding capacity cap & service_category slot uniqueness (Item 1)
  psql(`
    UPDATE public.clinic_settings SET setting_value = '{"max_per_day": 2}'::jsonb WHERE setting_key = 'boarding_capacity';
    INSERT INTO public.bookings (booking_ref, owner_name, phone, service_type, service_category, appointment_date, appointment_time, status)
    VALUES
      ('AT-B1', 'A', '9999999991', 'Dog Boarding', 'Boarding', '2026-12-10', 'Boarding (2026-12-10 to 2026-12-11)', 'Confirmed'),
      ('AT-B2', 'B', '9999999992', 'Cat Boarding', 'Boarding', '2026-12-10', 'Boarding (2026-12-10 to 2026-12-11)', 'Confirmed');
  `);
  const capErr = psql(
    `INSERT INTO public.bookings (booking_ref, owner_name, phone, service_type, service_category, appointment_date, appointment_time, status)
     VALUES ('AT-B3', 'C', '9999999993', 'Dog Boarding', 'Boarding', '2026-12-10', 'Boarding (2026-12-10 to 2026-12-11)', 'Confirmed');`,
    { expectFail: true }
  );
  assert.match(capErr, /boarding_capacity_reached/);
  console.log("  ✓ Boarding capacity cap enforced via clinic_settings + trigger");

  // 4b. Concurrent insert race test (two parallel transactions on same date with 1 slot remaining)
  psql(`
    INSERT INTO public.bookings (booking_ref, owner_name, phone, service_type, service_category, appointment_date, appointment_time, status)
    VALUES ('AT-CONC-0', 'Init', '9999999990', 'Dog Boarding', 'Boarding', '2026-12-15', 'Boarding (2026-12-15 to 2026-12-16)', 'Confirmed');
  `);
  const runConcInsert = (ref) =>
    execFileAsync("psql", [
      "-h", "127.0.0.1",
      "-p", String(PORT),
      "-U", "postgres",
      "-d", "postgres",
      "-v", "ON_ERROR_STOP=1",
      "-Atc",
      `BEGIN;
       INSERT INTO public.bookings (booking_ref, owner_name, phone, service_type, service_category, appointment_date, appointment_time, status)
       VALUES ('${ref}', 'Conc', '9999999999', 'Dog Boarding', 'Boarding', '2026-12-15', 'Boarding (2026-12-15 to 2026-12-16)', 'Confirmed');
       SELECT pg_sleep(0.2);
       COMMIT;`
    ]).then(() => ({ ok: true })).catch((err) => ({ ok: false, err: err.stderr || err.message }));

  const [r1, r2] = await Promise.all([runConcInsert("AT-CONC-1"), runConcInsert("AT-CONC-2")]);
  const successes = [r1, r2].filter((r) => r.ok).length;
  const failures = [r1, r2].filter((r) => !r.ok);
  assert.equal(successes, 1, `Expected exactly 1 concurrent insert to succeed, got ${successes}`);
  assert.equal(failures.length, 1);
  assert.match(failures[0].err, /boarding_capacity_reached/);
  const totalConc = psql(`SELECT COUNT(*) FROM public.bookings WHERE appointment_date = '2026-12-15' AND status = 'Confirmed' AND service_category = 'Boarding';`);
  assert.equal(totalConc, "2");
  console.log("  ✓ Concurrent boarding inserts serialized by pg_advisory_xact_lock (1 succeeded, 1 rejected)");

  // 5. Test purge_stale_pending_orders & purge_stale_pending_bookings (Item 4)
  psql(`
    INSERT INTO public.shop_orders (order_ref, customer_name, phone, payment_status, order_status, order_expiry_time)
    VALUES
      ('ORD-EXPIRED', 'A', '9999999991', 'Pending', 'Pending Payment', NOW() - INTERVAL '5 minutes'),
      ('ORD-ACTIVE', 'B', '9999999992', 'Pending', 'Pending Payment', NOW() + INTERVAL '25 minutes');
    INSERT INTO public.bookings (booking_ref, owner_name, phone, service_type, service_category, appointment_date, appointment_time, status, order_expiry_time)
    VALUES
      ('AT-EXPIRED', 'A', '9999999991', 'Full Bath', 'Grooming', '2026-12-11', '09:00 AM', 'Pending Payment', NOW() - INTERVAL '5 minutes'),
      ('AT-ACTIVE', 'B', '9999999992', 'Full Bath', 'Grooming', '2026-12-11', '11:00 AM', 'Pending Payment', NOW() + INTERVAL '25 minutes');
    SELECT public.purge_stale_pending_orders();
    SELECT public.purge_stale_pending_bookings();
  `);
  const orderStates = psql(`SELECT order_ref || ':' || order_status FROM public.shop_orders ORDER BY order_ref;`);
  assert.equal(orderStates, "ORD-ACTIVE:Pending Payment\nORD-EXPIRED:Expired");
  const bookingStates = psql(`SELECT booking_ref || ':' || status FROM public.bookings WHERE booking_ref IN ('AT-ACTIVE', 'AT-EXPIRED') ORDER BY booking_ref;`);
  assert.equal(bookingStates, "AT-ACTIVE:Pending Payment\nAT-EXPIRED:Expired");
  console.log("  ✓ purge_stale_pending_orders/bookings mark Expired (not deleted) only after order_expiry_time");

  console.log("\nALL POSTGRES MIGRATION & RLS TESTS PASSED");
} finally {
  if (!USE_EXISTING_PG) {
    try {
      run("pg_ctl", ["-D", PG_DIR, "stop", "-m", "immediate"]);
    } catch (_) {}
  }
  fs.rmSync(PG_DIR, { recursive: true, force: true });
}
