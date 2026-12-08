-- ==============================================================================
-- ALPHATAILS: DPDP ACT 2023 & DPDP RULES 2025 COMPLIANCE MIGRATION (ADDITIVE-FIRST)
-- 1. Tightens legacy RLS policies (DPDP-01: remove OR user_id IS NULL & USING (true))
-- 2. Adds consent_records table (DPDP-04: Rule 3 notice version, purpose & timestamps)
-- 3. Adds immutable audit_logs table (DPDP-07/12: Rule 6/7 >= 1-year security/PII audit trail)
-- 4. Adds grievance_requests table (DPDP-03: Rule 14 grievances, corrections & nominations)
-- 5. Adds TTL purge helpers & GST-preserving account anonymization RPC (DPDP-05: Rule 8)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. DPDP-01: TIGHTEN LEGACY RLS POLICIES (REMOVE OR user_id IS NULL / USING (true))
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'pets') THEN
        DROP POLICY IF EXISTS "pets_select_policy" ON public.pets;
        CREATE POLICY "pets_select_policy"
        ON public.pets FOR SELECT
        USING (
            (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
            OR (SELECT public.is_admin())
            OR (SELECT auth.role()) = 'service_role'
        );

        DROP POLICY IF EXISTS "pets_insert_policy" ON public.pets;
        CREATE POLICY "pets_insert_policy"
        ON public.pets FOR INSERT
        WITH CHECK (
            name IS NOT NULL
            AND (
                (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
                OR (SELECT public.is_admin())
                OR (SELECT auth.role()) = 'service_role'
            )
        );

        DROP POLICY IF EXISTS "pets_update_policy" ON public.pets;
        CREATE POLICY "pets_update_policy"
        ON public.pets FOR UPDATE
        USING (
            (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
            OR (SELECT public.is_admin())
            OR (SELECT auth.role()) = 'service_role'
        )
        WITH CHECK (name IS NOT NULL);

        DROP POLICY IF EXISTS "pets_delete_policy" ON public.pets;
        CREATE POLICY "pets_delete_policy"
        ON public.pets FOR DELETE
        USING (
            (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
            OR (SELECT public.is_admin())
            OR (SELECT auth.role()) = 'service_role'
        );
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'customer_pets') THEN
        ALTER TABLE public.customer_pets ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS "customer_pets_select_policy" ON public.customer_pets;
        CREATE POLICY "customer_pets_select_policy"
        ON public.customer_pets FOR SELECT
        USING (
            (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
            OR (SELECT public.is_admin())
            OR (SELECT auth.role()) = 'service_role'
        );

        DROP POLICY IF EXISTS "customer_pets_insert_policy" ON public.customer_pets;
        CREATE POLICY "customer_pets_insert_policy"
        ON public.customer_pets FOR INSERT
        WITH CHECK (
            name IS NOT NULL
            AND (
                (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
                OR (SELECT public.is_admin())
                OR (SELECT auth.role()) = 'service_role'
            )
        );
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'orders') THEN
        DROP POLICY IF EXISTS "orders_select_policy" ON public.orders;
        DROP POLICY IF EXISTS "Users can view own orders" ON public.orders;
        CREATE POLICY "orders_select_policy"
        ON public.orders FOR SELECT
        USING (
            (SELECT public.is_admin())
            OR (SELECT auth.role()) = 'service_role'
            OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
        );
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'order_items') THEN
        DROP POLICY IF EXISTS "order_items_select_policy" ON public.order_items;
        CREATE POLICY "order_items_select_policy"
        ON public.order_items FOR SELECT
        USING (
            (SELECT public.is_admin())
            OR (SELECT auth.role()) = 'service_role'
            OR EXISTS (
                SELECT 1 FROM public.shop_orders so
                WHERE so.id = order_items.order_id
                  AND so.user_id IS NOT NULL
                  AND so.user_id = (SELECT auth.uid())
            )
        );

        DROP POLICY IF EXISTS "order_items_insert_policy" ON public.order_items;
        CREATE POLICY "order_items_insert_policy"
        ON public.order_items FOR INSERT
        WITH CHECK (
            (SELECT auth.role()) = 'service_role'
            OR (SELECT public.is_admin())
        );
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'payments') THEN
        DROP POLICY IF EXISTS "payments_select_policy" ON public.payments;
        CREATE POLICY "payments_select_policy"
        ON public.payments FOR SELECT
        USING (
            (SELECT public.is_admin())
            OR (SELECT auth.role()) = 'service_role'
            OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
        );
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 2. DPDP-04: CONSENT LEDGER (public.consent_records)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.consent_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL,
    subject_ref TEXT,
    purpose TEXT NOT NULL,
    notice_version TEXT NOT NULL DEFAULT 'dpdp-2026-v1',
    consented BOOLEAN NOT NULL,
    source_page TEXT,
    ip_hash TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consent_records_user_created
    ON public.consent_records (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_consent_records_purpose_created
    ON public.consent_records (purpose, created_at DESC);

ALTER TABLE public.consent_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "consent_records_select_policy" ON public.consent_records;
CREATE POLICY "consent_records_select_policy"
ON public.consent_records FOR SELECT
USING (
    (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
);

DROP POLICY IF EXISTS "consent_records_service_write" ON public.consent_records;
CREATE POLICY "consent_records_service_write"
ON public.consent_records FOR ALL
USING ((SELECT auth.role()) = 'service_role')
WITH CHECK ((SELECT auth.role()) = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON public.consent_records FROM anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. DPDP-07 & DPDP-12: IMMUTABLE AUDIT LOGS (public.audit_logs, >= 1 YEAR RETENTION)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID,
    actor_role TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    resource_type TEXT,
    resource_id TEXT,
    reason TEXT,
    outcome TEXT NOT NULL DEFAULT 'success',
    meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_action
    ON public.audit_logs (created_at DESC, action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
    ON public.audit_logs (actor_id, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "audit_logs_admin_select" ON public.audit_logs;
CREATE POLICY "audit_logs_admin_select"
ON public.audit_logs FOR SELECT
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
);

DROP POLICY IF EXISTS "audit_logs_service_insert" ON public.audit_logs;
CREATE POLICY "audit_logs_service_insert"
ON public.audit_logs FOR INSERT
WITH CHECK ((SELECT auth.role()) = 'service_role');

REVOKE UPDATE, DELETE ON public.audit_logs FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only and immutable for DPDP Rule 6/7 compliance' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON public.audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
    BEFORE UPDATE OR DELETE ON public.audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- ------------------------------------------------------------------------------
-- 4. DPDP-03: DATA PRINCIPAL GRIEVANCE, CORRECTION & NOMINATION REQUESTS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.grievance_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL,
    ticket_ref TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL CHECK (category IN ('grievance', 'correction', 'nomination', 'erasure_support', 'consent_withdrawal')),
    subject TEXT NOT NULL,
    description TEXT NOT NULL,
    nominee_name TEXT,
    nominee_relation TEXT,
    status TEXT NOT NULL DEFAULT 'Open',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_grievance_requests_user_created
    ON public.grievance_requests (user_id, created_at DESC);

ALTER TABLE public.grievance_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "grievance_requests_select_policy" ON public.grievance_requests;
CREATE POLICY "grievance_requests_select_policy"
ON public.grievance_requests FOR SELECT
USING (
    (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
);

DROP POLICY IF EXISTS "grievance_requests_service_write" ON public.grievance_requests;
CREATE POLICY "grievance_requests_service_write"
ON public.grievance_requests FOR ALL
USING ((SELECT auth.role()) = 'service_role')
WITH CHECK ((SELECT auth.role()) = 'service_role');

REVOKE INSERT, UPDATE, DELETE ON public.grievance_requests FROM anon, authenticated;

-- ------------------------------------------------------------------------------
-- 5. DPDP-05: TTL PURGE HELPERS & GST-PRESERVING ACCOUNT ANONYMIZATION RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_expired_whatsapp_otps(retention INTERVAL DEFAULT INTERVAL '24 hours')
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    deleted_count INTEGER := 0;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'whatsapp_otps') THEN
        RETURN 0;
    END IF;
    DELETE FROM public.whatsapp_otps
    WHERE expires_at < NOW() - retention;
    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_old_app_logs(retention INTERVAL DEFAULT INTERVAL '90 days')
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    deleted_count INTEGER := 0;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'app_logs') THEN
        RETURN 0;
    END IF;
    DELETE FROM public.app_logs
    WHERE created_at < NOW() - retention;
    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$;

-- Anonymize personal identifiers while preserving anonymized GST/financial totals,
-- order_ref / booking_ref, cashfree_order_id, and timestamps for statutory tax compliance.
CREATE OR REPLACE FUNCTION public.anonymize_customer_account(target_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    scrubbed_orders INTEGER := 0;
    scrubbed_bookings INTEGER := 0;
    scrubbed_consults INTEGER := 0;
BEGIN
    IF target_user_id IS NULL THEN
        RAISE EXCEPTION 'target_user_id is required' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'pets') THEN
        DELETE FROM public.pets WHERE user_id = target_user_id;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'customer_pets') THEN
        DELETE FROM public.customer_pets WHERE user_id = target_user_id;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'shop_orders') THEN
        UPDATE public.shop_orders
        SET
            user_id = NULL,
            customer_name = 'Anonymized Customer',
            phone = '0000000000',
            delivery_address = '[Anonymized per DPDP Rule 8]',
            shipping_address = '[Anonymized per DPDP Rule 8]',
            raw_items_snapshot = CASE
                WHEN raw_items_snapshot IS NULL THEN NULL
                ELSE raw_items_snapshot - 'lat' - 'lon'
            END,
            updated_at = NOW()
        WHERE user_id = target_user_id;
        GET DIAGNOSTICS scrubbed_orders = ROW_COUNT;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'orders') THEN
        UPDATE public.orders
        SET
            user_id = NULL,
            customer_name = 'Anonymized Customer',
            delivery_address = '[Anonymized per DPDP Rule 8]',
            shipping_address = '[Anonymized per DPDP Rule 8]'
        WHERE user_id = target_user_id;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'bookings') THEN
        UPDATE public.bookings
        SET
            user_id = NULL,
            owner_name = 'Anonymized Customer',
            phone = '0000000000',
            email = NULL,
            pet_name = 'Pet',
            notes = '[Redacted]',
            updated_at = NOW()
        WHERE user_id = target_user_id;
        GET DIAGNOSTICS scrubbed_bookings = ROW_COUNT;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'doctor_consultations') THEN
        UPDATE public.doctor_consultations
        SET
            user_id = NULL,
            owner_name = 'Anonymized Customer',
            phone = '0000000000',
            email = NULL,
            pet_name = 'Pet',
            symptoms = '[Redacted]'
        WHERE user_id = target_user_id;
        GET DIAGNOSTICS scrubbed_consults = ROW_COUNT;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'contact_enquiries') THEN
        UPDATE public.contact_enquiries
        SET
            user_id = NULL,
            full_name = 'Anonymized Customer',
            phone = '0000000000',
            email = NULL,
            message = '[Redacted]'
        WHERE user_id = target_user_id;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'customer_profiles') THEN
        UPDATE public.customer_profiles
        SET
            full_name = 'Deleted User',
            phone = NULL,
            email = NULL,
            address = NULL,
            default_address = NULL,
            pincode = NULL,
            pet_name = NULL,
            updated_at = NOW()
        WHERE id = target_user_id;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'scrubbed_orders', scrubbed_orders,
        'scrubbed_bookings', scrubbed_bookings,
        'scrubbed_consults', scrubbed_consults
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.purge_expired_whatsapp_otps(INTERVAL) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.purge_old_app_logs(INTERVAL) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.anonymize_customer_account(UUID) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.unschedule('purge-expired-whatsapp-otps')
        WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-expired-whatsapp-otps');
        PERFORM cron.schedule(
            'purge-expired-whatsapp-otps',
            '15 * * * *',
            'SELECT public.purge_expired_whatsapp_otps();'
        );

        PERFORM cron.unschedule('purge-old-app-logs')
        WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-old-app-logs');
        PERFORM cron.schedule(
            'purge-old-app-logs',
            '30 3 * * *',
            'SELECT public.purge_old_app_logs();'
        );
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
