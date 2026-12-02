/**
 * AUTOMATED CONTRACT SUITE: CENTRALIZED LOGGING SYSTEM
 * Tests functions/_lib/logger.js and functions/api/log.js
 */

const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

async function run() {
  console.log("==================================================================");
  console.log("  AUTOMATED VERIFICATION: CENTRALIZED LOGGING SYSTEM SUITE        ");
  console.log("==================================================================");

  const loggerMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/_lib/logger.js")).href
  );
  const logEndpointMod = await import(
    pathToFileURL(path.resolve(__dirname, "../functions/api/log.js")).href
  );

  let passed = 0;
  async function test(name, fn) {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  }

  await test("redactSensitive masks tokens, passwords, secrets, and signatures", async () => {
    const redacted = loggerMod.redactSensitive({
      authorization: "Bearer secret_jwt",
      password: "my_password",
      twilio_auth_token: "tok_123",
      nested: { x_admin_key: "admin_123", okField: "safe_value" }
    });
    assert.strictEqual(redacted.authorization, "[REDACTED]");
    assert.strictEqual(redacted.password, "[REDACTED]");
    assert.strictEqual(redacted.twilio_auth_token, "[REDACTED]");
    assert.strictEqual(redacted.nested.okField, "safe_value");
  });

  await test("POST /api/log rejects empty/missing message with 400 MESSAGE_REQUIRED", async () => {
    const req = new Request("https://alphatails.in/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level: "error", event: "TEST" })
    });
    const res = await logEndpointMod.onRequestPost({ request: req, env: {} });
    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.error, "MESSAGE_REQUIRED");
  });

  await test("POST /api/log accepts valid client error report and returns requestId", async () => {
    const req = new Request("https://alphatails.in/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        level: "error",
        event: "UNCAUGHT_JS_ERROR",
        message: "Cannot read properties of null",
        pageUrl: "/shop",
        meta: { authorization: "Bearer should_redact", line: 42 }
      })
    });
    const res = await logEndpointMod.onRequestPost({ request: req, env: {} });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.ok, true);
    assert(typeof data.requestId === "string" && data.requestId.length > 5);
  });

  await test("GET /api/log rejects unauthenticated requests with 401", async () => {
    const req = new Request("https://alphatails.in/api/log", { method: "GET" });
    const res = await logEndpointMod.onRequestGet({ request: req, env: {} });
    assert.strictEqual(res.status, 401);
    const data = await res.json();
    assert.strictEqual(data.error, "UNAUTHORIZED_ADMIN_REQUIRED");
  });

  await test("GET /api/log returns recent logs when authorized as admin", async () => {
    const originalFetch = global.fetch;
    global.fetch = async (url) => {
      assert(url.includes("/rest/v1/app_logs"));
      return new Response(
        JSON.stringify([{ id: "1", level: "error", event: "TEST_ERR", message: "Boom" }]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    try {
      const req = new Request("https://alphatails.in/api/log?level=error&limit=10", {
        method: "GET",
        headers: { "x-admin-key": "test_admin_key" }
      });
      const res = await logEndpointMod.onRequestGet({
        request: req,
        env: {
          ADMIN_API_KEY: "test_admin_key",
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "sb_service"
        }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.ok, true);
      assert.strictEqual(data.count, 1);
      assert.strictEqual(data.logs[0].event, "TEST_ERR");
    } finally {
      global.fetch = originalFetch;
    }
  });

  console.log(`\nResults: ${passed}/5 tests passed (0 failed)`);
}

run().catch((err) => {
  console.error("LOGGING TEST SUITE FAILED:", err);
  process.exit(1);
});
