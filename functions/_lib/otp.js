/**
 * Shared OTP HMAC-SHA256 helper.
 * Always keys HMAC with dedicated OTP_HMAC_SECRET and binds phoneDigits + otp.
 */
export async function hashOtp(phoneDigits, otp, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${phoneDigits}:${otp}`));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
