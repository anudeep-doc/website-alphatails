#!/usr/bin/env node
/**
 * scripts/test_r2_twilio_suite.js
 *
 * Master Verification Test Suite for 100% Cloudflare Pages + R2 + Twilio SMS Integration.
 * Orchestrates and executes:
 * 1. Cloudflare R2 Upload Contract Suite (scripts/test_r2_upload_contract.js)
 * 2. Twilio SMS Contract Suite (scripts/test_twilio_sms_contract.js)
 * 3. Cloudflare Pages Config & Audit Suite (scripts/test_cf_pages_config.js)
 */

const { runR2UploadContractSuite } = require("./test_r2_upload_contract.js");
const { runWhatsAppContractSuite } = require("./test_twilio_sms_contract.js");
const { runCfPagesConfigSuite } = require("./test_cf_pages_config.js");

async function runMasterSuite() {
  console.log("==================================================================");
  console.log("   ALPHATAILS 100% CLOUDFLARE ZERO-FAKE VERIFICATION SUITE        ");
  console.log("==================================================================");
  const startTime = Date.now();

  try {
    // 1. Cloudflare R2 Pages Function Contract
    await runR2UploadContractSuite();

    // 2. Meta WhatsApp Cloud API Pages Function Contract
    await runWhatsAppContractSuite();

    // 3. Cloudflare Pages Config, _headers, .dev.vars.example & Zero-Vercel Audit
    await runCfPagesConfigSuite();

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log("==================================================================");
    console.log(`✓ ALL ZERO-FAKE AUTOMATED CONTRACT SUITES COMPLETED IN ${elapsed}s`);
    console.log("✓ Exit Code: 0");
    console.log("==================================================================\n");

    process.exit(0);
  } catch (err) {
    console.error("\n❌ MASTER SUITE FAILURE:", err);
    process.exit(1);
  }
}

if (require.main === module) {
  runMasterSuite();
}

module.exports = { runMasterSuite };
