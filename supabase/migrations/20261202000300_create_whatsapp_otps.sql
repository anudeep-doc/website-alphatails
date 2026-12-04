-- ==============================================================================
-- ALPHATAILS: WHATSAPP OTP VERIFICATION TABLE (public.whatsapp_otps)
-- Stores SHA-256 hashed 6-digit OTPs for one-time WhatsApp signup verification.
-- Strictly accessible only by server-side service_role.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.whatsapp_otps (
    phone TEXT PRIMARY KEY,
    otp_hash TEXT NOT NULL,
    full_name TEXT,
    email TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.whatsapp_otps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "whatsapp_otps_service_role_all" ON public.whatsapp_otps;
CREATE POLICY "whatsapp_otps_service_role_all"
ON public.whatsapp_otps
FOR ALL
USING ((SELECT auth.role()) = 'service_role')
WITH CHECK ((SELECT auth.role()) = 'service_role');
