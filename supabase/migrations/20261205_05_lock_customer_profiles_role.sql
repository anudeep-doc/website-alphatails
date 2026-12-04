-- ==============================================================================
-- ALPHATAILS: PREVENT ROLE ESCALATION ON public.customer_profiles
-- 1. Tightens profiles_insert_policy & profiles_update_policy so authenticated
--    users can only insert role = 'customer' and cannot modify role on update.
-- 2. Adds BEFORE INSERT OR UPDATE trigger enforcing role immutability for
--    non-service_role callers.
-- ==============================================================================

DROP POLICY IF EXISTS "profiles_insert_policy" ON public.customer_profiles;
CREATE POLICY "profiles_insert_policy"
ON public.customer_profiles FOR INSERT
WITH CHECK (
    (id = (SELECT auth.uid()) AND role = 'customer')
    OR (SELECT auth.role()) = 'service_role'
);

DROP POLICY IF EXISTS "profiles_update_policy" ON public.customer_profiles;
CREATE POLICY "profiles_update_policy"
ON public.customer_profiles FOR UPDATE
USING (
    id = (SELECT auth.uid())
    OR (SELECT auth.role()) = 'service_role'
)
WITH CHECK (
    (
        id = (SELECT auth.uid())
        AND role = (SELECT cp.role FROM public.customer_profiles cp WHERE cp.id = (SELECT auth.uid()))
    )
    OR (SELECT auth.role()) = 'service_role'
);

CREATE OR REPLACE FUNCTION public.prevent_customer_role_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF current_user IN ('postgres', 'supabase_admin') OR (SELECT auth.role()) = 'service_role' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' AND NEW.role IS DISTINCT FROM 'customer' THEN
        RAISE EXCEPTION 'Cannot set non-customer role on signup/insert' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role THEN
        RAISE EXCEPTION 'Cannot modify account role' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_customer_role_escalation ON public.customer_profiles;
CREATE TRIGGER trg_prevent_customer_role_escalation
    BEFORE INSERT OR UPDATE ON public.customer_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_customer_role_escalation();
