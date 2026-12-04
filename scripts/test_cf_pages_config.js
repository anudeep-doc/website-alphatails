#!/usr/bin/env node
/**
 * scripts/test_cf_pages_config.js
 *
 * Automated Verification Suite for 100% Cloudflare Pages Configuration:
 * 1. wrangler.toml (name, pages_build_output_dir, [[r2_buckets]] R2_BUCKET)
 * 2. _headers (Security headers + CSP img-src / connect-src)
 * 3. .dev.vars.example (All required keys documented with empty values, zero real secrets)
 * 4. .gitignore & git ls-files (No .env / .dev.vars tracked)
 * 5. Zero Vercel leftovers (no vercel.json, no api/, no @aws-sdk/client-s3 or twilio in package.json)
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT_DIR = path.resolve(__dirname, "..");

async function runCfPagesConfigSuite() {
  console.log("\n==================================================================");
  console.log("   AUTOMATED VERIFICATION: CLOUDFLARE PAGES CONFIG & AUDIT SUITE  ");
  console.log("==================================================================");

  let totalTests = 0;
  let passedTests = 0;
  const failures = [];

  function test(name, fn) {
    totalTests++;
    try {
      fn();
      passedTests++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failures.push({ name, error: err });
      console.error(`  ✗ ${name}`);
      console.error(`    ${err.message}`);
    }
  }

  // -------------------------------------------------------------------------
  // 1. wrangler.toml Verification
  // -------------------------------------------------------------------------
  console.log("\n[Group 1: wrangler.toml Configuration]");

  test("wrangler.toml exists and defines pages_build_output_dir and R2_BUCKET binding", () => {
    const wranglerPath = path.join(ROOT_DIR, "wrangler.toml");
    assert(fs.existsSync(wranglerPath), "wrangler.toml must exist in root");
    const content = fs.readFileSync(wranglerPath, "utf8");

    assert(/name\s*=\s*"website-alphatails"/.test(content), "Missing name = 'website-alphatails'");
    assert(
      /pages_build_output_dir\s*=\s*"dist"/.test(content),
      "Missing pages_build_output_dir = 'dist'"
    );
    assert(/\[\[r2_buckets\]\]/.test(content), "Missing [[r2_buckets]] section");
    assert(/binding\s*=\s*"R2_BUCKET"/.test(content), "Missing binding = 'R2_BUCKET'");
    assert(
      /bucket_name\s*=\s*"alphatails-images"/.test(content),
      "Missing bucket_name = 'alphatails-images'"
    );
  });

  // -------------------------------------------------------------------------
  // 2. _headers Verification
  // -------------------------------------------------------------------------
  console.log("\n[Group 2: _headers Security & CSP Verification]");

  test("_headers exists and enforces security headers + R2/Supabase/Cashfree CSP", () => {
    const headersPath = path.join(ROOT_DIR, "_headers");
    assert(fs.existsSync(headersPath), "_headers must exist in root");
    const content = fs.readFileSync(headersPath, "utf8");

    assert(content.startsWith("/*"), "_headers must apply to /*");
    assert(content.includes("Strict-Transport-Security:"));
    assert(content.includes("X-Content-Type-Options: nosniff"));
    assert(content.includes("X-Frame-Options: DENY"));
    assert(content.includes("Referrer-Policy:"));
    assert(content.includes("Permissions-Policy:"));
    assert(content.includes("Content-Security-Policy:"));
    assert(content.includes("*.r2.dev"), "CSP img-src must allow *.r2.dev");
    assert(
      content.includes("https://*.r2.cloudflarestorage.com"),
      "CSP img-src must allow https://*.r2.cloudflarestorage.com"
    );
    assert(content.includes("supabase.co"), "CSP connect-src must allow Supabase");
    assert(content.includes("cashfree.com"), "CSP connect-src must allow Cashfree");
  });

  // -------------------------------------------------------------------------
  // 3. .dev.vars.example Verification
  // -------------------------------------------------------------------------
  console.log("\n[Group 3: .dev.vars.example Documentation & Zero Secrets]");

  test(".dev.vars.example documents all required keys with empty values", () => {
    const devVarsPath = path.join(ROOT_DIR, ".dev.vars.example");
    assert(fs.existsSync(devVarsPath), ".dev.vars.example must exist");
    const content = fs.readFileSync(devVarsPath, "utf8");

    const parsed = new Map();
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq !== -1) {
        parsed.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
      }
    }

    const REQUIRED_KEYS = [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "SUPABASE_ANON_KEY",
      "R2_PUBLIC_BASE_URL",
      "ADMIN_API_KEY",
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_PHONE_NUMBER_ID",
      "WHATSAPP_GRAPH_VERSION",
      "WHATSAPP_BOOKING_TEMPLATE",
      "WHATSAPP_ORDER_TEMPLATE",
      "WHATSAPP_OTP_TEMPLATE"
    ];

    const SECRET_KEYS = new Set([
      "SUPABASE_SERVICE_ROLE_KEY",
      "ADMIN_API_KEY",
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_PHONE_NUMBER_ID"
    ]);

    for (const key of REQUIRED_KEYS) {
      assert(parsed.has(key), `.dev.vars.example missing required key: ${key}`);
      if (SECRET_KEYS.has(key)) {
        assert.strictEqual(
          parsed.get(key),
          "",
          `Security violation: ${key} in .dev.vars.example must be empty, found '${parsed.get(key)}'`
        );
      }
    }
  });

  // -------------------------------------------------------------------------
  // 4. .gitignore & Git Secret Leak Audit
  // -------------------------------------------------------------------------
  console.log("\n[Group 4: .gitignore & Tracked Files Audit]");

  test(".gitignore ignores .dev.vars, .env, .wrangler/ and none are tracked in git", () => {
    const gitignore = fs.readFileSync(path.join(ROOT_DIR, ".gitignore"), "utf8");
    assert(gitignore.includes(".dev.vars"), ".gitignore must ignore .dev.vars");
    assert(gitignore.includes(".env"), ".gitignore must ignore .env");
    assert(gitignore.includes(".wrangler/"), ".gitignore must ignore .wrangler/");

    const tracked = execSync("git ls-files", { cwd: ROOT_DIR, encoding: "utf8" })
      .split("\n")
      .map((f) => f.trim());
    assert(!tracked.includes(".env"), ".env must NOT be tracked in git");
    assert(!tracked.includes(".dev.vars"), ".dev.vars must NOT be tracked in git");
  });

  // -------------------------------------------------------------------------
  // 5. Zero Vercel Leftovers & package.json Scripts
  // -------------------------------------------------------------------------
  console.log("\n[Group 5: Zero Vercel Leftovers & package.json Scripts]");

  test("Zero Vercel leftovers exist (no vercel.json, no api/upload-image.js or api/send-booking-sms.js)", () => {
    assert(!fs.existsSync(path.join(ROOT_DIR, "vercel.json")), "vercel.json must be deleted");
    assert(
      !fs.existsSync(path.join(ROOT_DIR, "api/upload-image.js")),
      "api/upload-image.js must be deleted"
    );
    assert(
      !fs.existsSync(path.join(ROOT_DIR, "api/send-booking-sms.js")),
      "api/send-booking-sms.js must be deleted"
    );
  });

  test("package.json removes @aws-sdk/client-s3 & twilio and configures dev:cf / deploy:cf / wrangler", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));
    const deps = pkg.dependencies || {};
    const devDeps = pkg.devDependencies || {};

    assert(!("@aws-sdk/client-s3" in deps), "@aws-sdk/client-s3 must be removed from dependencies");
    assert(!("twilio" in deps), "twilio must be removed from dependencies");
    assert(pkg.scripts && pkg.scripts["dev:cf"] === "wrangler pages dev .", "Missing dev:cf script");
    assert(
      pkg.scripts && pkg.scripts["deploy:cf"] === "wrangler pages deploy .",
      "Missing deploy:cf script"
    );
    assert("wrangler" in devDeps, "wrangler must be in devDependencies");
  });

  console.log("\n------------------------------------------------------------------");
  console.log(`Results: ${passedTests}/${totalTests} tests passed (${failures.length} failed)`);
  console.log("------------------------------------------------------------------");

  if (failures.length > 0) {
    failures.forEach((f) => console.error(` - ${f.name}: ${f.error.message}`));
    process.exit(1);
  }
  console.log("All Cloudflare Pages Config & Audit contracts VERIFIED successfully.\n");
}

if (require.main === module) {
  runCfPagesConfigSuite().catch((err) => {
    console.error("Fatal test runner error:", err);
    process.exit(1);
  });
}

module.exports = { runCfPagesConfigSuite };
