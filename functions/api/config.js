/**
 * Cloudflare Pages Function: GET /api/config
 * Exposes public client-safe Supabase configuration from Cloudflare Pages env.
 * Never exposes server-side secrets (SUPABASE_SERVICE_ROLE_KEY, etc.).
 */
export async function onRequestGet(context) {
  const { env } = context;
  const supabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim() : "";
  const supabaseAnonKey =
    typeof env.SUPABASE_ANON_KEY === "string" ? env.SUPABASE_ANON_KEY.trim() : "";

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error("[CONFIG] SUPABASE_URL or SUPABASE_ANON_KEY is missing in Cloudflare Pages env.");
    return new Response(
      JSON.stringify({
        ok: false,
        error: "SUPABASE_CONFIG_MISSING",
        message: "Supabase URL or Anon Key is not configured on the server."
      }),
      {
        status: 500,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store"
        }
      }
    );
  }

  return new Response(
    JSON.stringify({
      ok: true,
      supabaseUrl,
      supabaseAnonKey
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400"
      }
    }
  );
}
