import { verifyAdminAuth } from "./upload-image.js";

export const DEFAULT_HOME_BANNERS = {
  vet: {
    key: "vet",
    badge: "EXPERT VETERINARY CARE",
    title: "Comprehensive Clinic Consultations",
    subtitle: "Book your pet's clinic or doorstep visit in seconds",
    href: "/consultation",
    image_url: "https://images.unsplash.com/photo-1628009368231-7bb7cfcb0def?auto=format&fit=crop&w=1200&q=80"
  },
  grooming: {
    key: "grooming",
    badge: "HYGIENIC GROOMING",
    title: "Hygienic Grooming",
    subtitle: "Stress-free bath & styling",
    href: "/booking",
    image_url: "https://images.unsplash.com/photo-1516734212186-a967f81ad0d7?auto=format&fit=crop&w=600&q=80"
  },
  store: {
    key: "store",
    badge: "EVERYDAY PET STORE",
    title: "Everyday Pet Store",
    subtitle: "Authentic food & essentials",
    href: "/shop",
    image_url: "https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?auto=format&fit=crop&w=600&q=80"
  }
};

function jsonResponse(payload, status = 200, cacheControl = "no-store") {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl
    }
  });
}

function getSupabaseAdminConfig(env = {}) {
  const supabaseUrl =
    typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const serviceKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return { supabaseUrl, serviceKey, configured: Boolean(supabaseUrl && serviceKey) };
}

function sanitizeImageUrl(raw, fallback) {
  const val = typeof raw === "string" ? raw.trim() : "";
  if (!val) return fallback;
  if (/^https:\/\//i.test(val) || /^\/[^/]/.test(val)) return val.slice(0, 1000);
  return fallback;
}

function mergeBanners(rawValue) {
  const src = rawValue && typeof rawValue === "object" ? rawValue : {};
  const merged = {};
  for (const key of ["vet", "grooming", "store"]) {
    const def = DEFAULT_HOME_BANNERS[key];
    const item = src[key] && typeof src[key] === "object" ? src[key] : {};
    merged[key] = {
      key,
      badge: typeof item.badge === "string" && item.badge.trim() ? item.badge.trim().slice(0, 60) : def.badge,
      title: typeof item.title === "string" && item.title.trim() ? item.title.trim().slice(0, 100) : def.title,
      subtitle: typeof item.subtitle === "string" && item.subtitle.trim() ? item.subtitle.trim().slice(0, 160) : def.subtitle,
      href: def.href,
      image_url: sanitizeImageUrl(item.image_url, def.image_url)
    };
  }
  return merged;
}

export async function onRequestGet(context) {
  const { env } = context;
  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: true, banners: mergeBanners(null) }, 200, "public, max-age=60, must-revalidate");
  }

  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/clinic_settings?setting_key=eq.home_banners&select=setting_value&limit=1`,
      {
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`
        }
      }
    );
    if (!res.ok) {
      return jsonResponse({ ok: true, banners: mergeBanners(null) }, 200, "public, max-age=60, must-revalidate");
    }
    const rows = await res.json().catch(() => []);
    const stored = Array.isArray(rows) ? rows[0]?.setting_value : null;
    return jsonResponse({ ok: true, banners: mergeBanners(stored) }, 200, "public, max-age=60, must-revalidate");
  } catch (_) {
    return jsonResponse({ ok: true, banners: mergeBanners(null) }, 200, "public, max-age=60, must-revalidate");
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const authCheck = await verifyAdminAuth(request, env);
  if (!authCheck.authorized) {
    return jsonResponse(
      { ok: false, error: authCheck.error || "UNAUTHORIZED", message: "Administrator access required." },
      401
    );
  }

  const cfg = getSupabaseAdminConfig(env);
  if (!cfg.configured) {
    return jsonResponse({ ok: false, error: "SUPABASE_NOT_CONFIGURED", message: "Database is not configured." }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return jsonResponse({ ok: false, error: "INVALID_JSON", message: "Malformed JSON body." }, 400);
  }

  const banners = mergeBanners(body?.banners || body);

  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/clinic_settings?on_conflict=setting_key`,
    {
      method: "POST",
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=representation"
      },
      body: JSON.stringify({
        setting_key: "home_banners",
        setting_value: banners,
        updated_at: new Date().toISOString()
      })
    }
  );

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    return jsonResponse(
      { ok: false, error: "SAVE_FAILED", message: `Failed to save home banners (${res.status}): ${txt}` },
      500
    );
  }

  return jsonResponse({ ok: true, banners });
}
