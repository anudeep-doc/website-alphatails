# Self-Hosted Vendor Scripts

All third-party browser libraries (except Cashfree's dynamic `sdk.cashfree.com/js/v3/cashfree.js`) are self-hosted in `vendor/` so `Content-Security-Policy` `script-src` only permits `'self'` and `https://sdk.cashfree.com`.

| File | Package & Version | Source URL | SHA-384 Integrity |
|---|---|---|---|
| `vendor/supabase.min.js` | `@supabase/supabase-js@2.120.0` | `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.min.js` | `sha384-WNkkpSDVun++lc5olg6hk3UJoG6WIndnfdfLtjOTYBJYWqroRMUETn46wGgXAmM5` |
| `vendor/email.min.js` | `@emailjs/browser@4.4.1` | `https://cdn.jsdelivr.net/npm/@emailjs/browser@4.4.1/dist/email.min.js` | `sha384-SALc35EccAf6RzGw4iNsyj7kTPr33K7RoGzYu+7heZhT8s0GZouafRiCg1qy44AS` |
