-- ==============================================================================
-- ALPHATAILS: UNIQUE PHONE & SERVER-ONLY PHONE UPDATES ON customer_profiles
-- 1. Enforces UNIQUE(phone) for non-empty phone numbers.
-- 2. Prevents non-service_role callers from modifying customer_profiles.phone
--    directly; phone changes must go through POST /api/profile/update-phone.
-- ==============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_profiles_phone_unique
    ON public.customer_profiles (phone)
    WHERE phone IS NOT NULL AND length(btrim(phone)) > 0;

CREATE OR REPLACE FUNCTION public.prevent_customer_contact_tampering()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
    IF (SELECT auth.role()) = 'service_role' OR current_user IN ('postgres', 'supabase_admin') THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' AND NEW.phone IS NOT NULL AND length(btrim(NEW.phone)) > 0 THEN
        RAISE EXCEPTION 'Phone must be set via server-side verification' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.phone IS DISTINCT FROM OLD.phone THEN
        RAISE EXCEPTION 'Phone changes must go through server endpoint' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_customer_contact_tampering ON public.customer_profiles;
CREATE TRIGGER trg_prevent_customer_contact_tampering
    BEFORE INSERT OR UPDATE ON public.customer_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_customer_contact_tampering();
