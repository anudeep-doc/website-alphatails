-- ==============================================================================
-- ALPHATAILS: LOCK public.doctor_consultations RLS (SERVER-SIDE INSERTS ONLY)
-- Direct client INSERTs are revoked; all inserts go through POST /api/consultations
-- using service_role. Drops all pre-existing policies dynamically via pg_policies.
-- ==============================================================================

ALTER TABLE IF EXISTS public.doctor_consultations ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON public.doctor_consultations FROM anon, authenticated;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'doctor_consultations'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.doctor_consultations', pol.policyname);
    END LOOP;
END
$$;

CREATE POLICY "consultations_insert_policy"
ON public.doctor_consultations FOR INSERT
WITH CHECK ((SELECT auth.role()) = 'service_role');

CREATE POLICY "consultations_select_policy"
ON public.doctor_consultations FOR SELECT
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
);

CREATE POLICY "consultations_update_policy"
ON public.doctor_consultations FOR UPDATE
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
)
WITH CHECK (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
);
