-- ==============================================================================
-- ALPHATAILS: LOCK public.doctor_consultations RLS (SERVER-SIDE INSERTS ONLY)
-- Direct client INSERTs are revoked; all inserts go through POST /api/consultations
-- using service_role. Authenticated users can only SELECT their own consultations.
-- ==============================================================================

REVOKE INSERT, UPDATE, DELETE ON public.doctor_consultations FROM anon, authenticated;

DROP POLICY IF EXISTS "Anyone can create consultation" ON public.doctor_consultations;
DROP POLICY IF EXISTS "Public can insert doctor_consultations" ON public.doctor_consultations;
DROP POLICY IF EXISTS "consultations_insert_policy" ON public.doctor_consultations;
CREATE POLICY "consultations_insert_policy"
ON public.doctor_consultations FOR INSERT
WITH CHECK ((SELECT auth.role()) = 'service_role');

DROP POLICY IF EXISTS "consultations_select_policy" ON public.doctor_consultations;
CREATE POLICY "consultations_select_policy"
ON public.doctor_consultations FOR SELECT
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
);

DROP POLICY IF EXISTS "consultations_update_policy" ON public.doctor_consultations;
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
