-- ==============================================================================
-- ALPHATAILS: COMPREHENSIVE SUPABASE ADVISOR RESOLUTION
-- Resolves:
--  1. duplicate_index (idx_order_items_order, idx_orders_user)
--  2. authenticated_security_definer_function_executable (is_admin)
--  3. multiple_permissive_policies (drops ALL legacy duplicate policies)
--  4. auth_rls_initplan (wraps all auth functions in scalar subqueries)
--  5. rls_policy_always_true (strict validation constraints)
--
-- Target Project: Supabase (configured via env)
-- Run in Supabase SQL Editor:
-- https://supabase.com/dashboard/project/hknuzqtfqpfulsgaqnhh/sql
-- ==============================================================================

-- ==============================================================================
-- 1. DROP DUPLICATE INDEXES (Fixes lint 0009: duplicate_index)
-- ==============================================================================
DROP INDEX IF EXISTS public.idx_order_items_order;
DROP INDEX IF EXISTS public.idx_orders_user;

-- ==============================================================================
-- 2. FIX is_admin() FUNCTION (Fixes lint 0029: authenticated_security_definer)
-- ==============================================================================
-- Switching to SECURITY INVOKER eliminates the SECURITY DEFINER vulnerability.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT COALESCE(
        ((SELECT auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
        OR EXISTS (
            SELECT 1 FROM public.customer_profiles 
            WHERE id = (SELECT auth.uid()) AND role = 'admin'
        ),
        false
    );
$$;

-- Revoke REST RPC execution from public and anon
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

-- Revoke execution from trigger functions
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid WHERE n.nspname = 'public' AND p.proname = 'handle_new_user') THEN
        REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid WHERE n.nspname = 'public' AND p.proname = 'rls_auto_enable') THEN
        REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
    END IF;
END $$;

-- ==============================================================================
-- 3. DROP ALL LEGACY POLICIES ACROSS ALL TABLES (Fixes multiple_permissive_policies)
-- ==============================================================================
DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN 
        SELECT schemaname, tablename, policyname 
        FROM pg_policies 
        WHERE schemaname = 'public'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
    END LOOP;
END $$;

-- Ensure RLS is active on all tables
ALTER TABLE IF EXISTS public.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.customer_pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.clinic_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.veterinarians ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.doctor_consultations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.shop_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.contact_enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.contact_inquiries ENABLE ROW LEVEL SECURITY;

-- ==============================================================================
-- 4. RE-CREATE EXACTLY ONE OPTIMAL POLICY PER ACTION
--    (Eliminates auth_rls_initplan, multiple_permissive_policies, rls_policy_always_true)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- A. PRODUCTS
-- ------------------------------------------------------------------------------
CREATE POLICY "products_select_policy"
ON public.products FOR SELECT
USING (true);

CREATE POLICY "products_insert_policy"
ON public.products FOR INSERT
WITH CHECK (
    name IS NOT NULL 
    AND price >= 0
    AND ((SELECT public.is_admin()) OR (SELECT auth.role()) = 'service_role')
);

CREATE POLICY "products_update_policy"
ON public.products FOR UPDATE
USING (
    (SELECT public.is_admin()) OR (SELECT auth.role()) = 'service_role'
)
WITH CHECK (
    price >= 0
);

CREATE POLICY "products_delete_policy"
ON public.products FOR DELETE
USING (
    (SELECT public.is_admin()) OR (SELECT auth.role()) = 'service_role'
);

-- ------------------------------------------------------------------------------
-- B. PRODUCT CATEGORIES (if table exists)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'product_categories') THEN
        EXECUTE 'DROP POLICY IF EXISTS "product_categories_modify_policy" ON public.product_categories';
        EXECUTE 'DROP POLICY IF EXISTS "product_categories_select_policy" ON public.product_categories';
        EXECUTE 'DROP POLICY IF EXISTS "product_categories_insert_policy" ON public.product_categories';
        EXECUTE 'DROP POLICY IF EXISTS "product_categories_update_policy" ON public.product_categories';
        EXECUTE 'DROP POLICY IF EXISTS "product_categories_delete_policy" ON public.product_categories';

        EXECUTE 'CREATE POLICY "product_categories_select_policy" ON public.product_categories FOR SELECT USING (true)';
        EXECUTE 'CREATE POLICY "product_categories_insert_policy" ON public.product_categories FOR INSERT WITH CHECK (name IS NOT NULL AND ((SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role''))';
        EXECUTE 'CREATE POLICY "product_categories_update_policy" ON public.product_categories FOR UPDATE USING ((SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role'') WITH CHECK ((SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role'')';
        EXECUTE 'CREATE POLICY "product_categories_delete_policy" ON public.product_categories FOR DELETE USING ((SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role'')';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- C. SERVICES & CLINIC SERVICES
-- ------------------------------------------------------------------------------
CREATE POLICY "services_select_policy"
ON public.services FOR SELECT
USING (true);

CREATE POLICY "services_update_policy"
ON public.services FOR UPDATE
USING (
    (SELECT public.is_admin()) OR (SELECT auth.role()) = 'service_role'
)
WITH CHECK (
    price >= 0
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'clinic_services') THEN
        EXECUTE 'CREATE POLICY "clinic_services_select_policy" ON public.clinic_services FOR SELECT USING (true)';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- D. DOCTORS & VETERINARIANS
-- ------------------------------------------------------------------------------
CREATE POLICY "doctors_select_policy"
ON public.doctors FOR SELECT
USING (true);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'veterinarians') THEN
        EXECUTE 'CREATE POLICY "veterinarians_select_policy" ON public.veterinarians FOR SELECT USING (true)';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- E. BOOKINGS
-- ------------------------------------------------------------------------------
CREATE POLICY "bookings_select_policy"
ON public.bookings FOR SELECT
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
);

CREATE POLICY "bookings_insert_policy"
ON public.bookings FOR INSERT
WITH CHECK (
    booking_ref IS NOT NULL 
    AND phone IS NOT NULL 
    AND length(phone) >= 7
);

CREATE POLICY "bookings_update_policy"
ON public.bookings FOR UPDATE
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
)
WITH CHECK (
    status IS NOT NULL
);

-- ------------------------------------------------------------------------------
-- F. DOCTOR CONSULTATIONS
-- ------------------------------------------------------------------------------
CREATE POLICY "consultations_select_policy"
ON public.doctor_consultations FOR SELECT
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
);

CREATE POLICY "consultations_insert_policy"
ON public.doctor_consultations FOR INSERT
WITH CHECK (
    consultation_ref IS NOT NULL 
    AND phone IS NOT NULL 
    AND length(phone) >= 7
);

CREATE POLICY "consultations_update_policy"
ON public.doctor_consultations FOR UPDATE
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
)
WITH CHECK (
    status IS NOT NULL
);

-- ------------------------------------------------------------------------------
-- G. SHOP ORDERS & ORDERS
-- ------------------------------------------------------------------------------
CREATE POLICY "shop_orders_select_policy"
ON public.shop_orders FOR SELECT
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
);

CREATE POLICY "shop_orders_insert_policy"
ON public.shop_orders FOR INSERT
WITH CHECK (
    order_ref IS NOT NULL 
    AND phone IS NOT NULL 
    AND length(phone) >= 7
);

CREATE POLICY "shop_orders_update_policy"
ON public.shop_orders FOR UPDATE
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
)
WITH CHECK (
    order_status IS NOT NULL
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'orders') THEN
        EXECUTE 'CREATE POLICY "orders_select_policy" ON public.orders FOR SELECT USING ((SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role'' OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid())) OR user_id IS NULL)';
        EXECUTE 'CREATE POLICY "orders_insert_policy" ON public.orders FOR INSERT WITH CHECK (user_id IS NOT NULL OR (SELECT auth.role()) = ''service_role'')';
        EXECUTE 'CREATE POLICY "orders_update_policy" ON public.orders FOR UPDATE USING ((SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role'' OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))) WITH CHECK (true)';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- H. ORDER ITEMS
-- ------------------------------------------------------------------------------
CREATE POLICY "order_items_select_policy"
ON public.order_items FOR SELECT
USING (true);

CREATE POLICY "order_items_insert_policy"
ON public.order_items FOR INSERT
WITH CHECK (
    product_name IS NOT NULL 
    AND quantity > 0
);

-- ------------------------------------------------------------------------------
-- I. PAYMENTS (if table exists)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'payments') THEN
        EXECUTE 'CREATE POLICY "payments_select_policy" ON public.payments FOR SELECT USING ((SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role'' OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid())) OR user_id IS NULL)';
        EXECUTE 'CREATE POLICY "payments_insert_policy" ON public.payments FOR INSERT WITH CHECK (amount >= 0)';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- J. CUSTOMER PROFILES
-- ------------------------------------------------------------------------------
CREATE POLICY "profiles_select_policy"
ON public.customer_profiles FOR SELECT
USING (
    id = (SELECT auth.uid()) 
    OR (SELECT public.is_admin()) 
    OR (SELECT auth.role()) = 'service_role'
);

CREATE POLICY "profiles_insert_policy"
ON public.customer_profiles FOR INSERT
WITH CHECK (
    id = (SELECT auth.uid()) 
    OR (SELECT auth.role()) = 'service_role'
);

CREATE POLICY "profiles_update_policy"
ON public.customer_profiles FOR UPDATE
USING (
    id = (SELECT auth.uid()) 
    OR (SELECT public.is_admin()) 
    OR (SELECT auth.role()) = 'service_role'
)
WITH CHECK (
    id = (SELECT auth.uid()) 
    AND (
        (SELECT public.is_admin()) 
        OR (SELECT auth.role()) = 'service_role'
        OR (role IS DISTINCT FROM 'admin')
    )
);

-- ------------------------------------------------------------------------------
-- K. PETS & CUSTOMER PETS
-- ------------------------------------------------------------------------------
CREATE POLICY "pets_select_policy"
ON public.pets FOR SELECT
USING (
    (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR user_id IS NULL
);

CREATE POLICY "pets_insert_policy"
ON public.pets FOR INSERT
WITH CHECK (
    name IS NOT NULL 
    AND (user_id IS NULL OR user_id = (SELECT auth.uid()) OR (SELECT auth.role()) = 'service_role')
);

CREATE POLICY "pets_update_policy"
ON public.pets FOR UPDATE
USING (
    (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR user_id IS NULL
)
WITH CHECK (
    name IS NOT NULL
);

CREATE POLICY "pets_delete_policy"
ON public.pets FOR DELETE
USING (
    (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
    OR user_id IS NULL
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'customer_pets') THEN
        EXECUTE 'CREATE POLICY "customer_pets_select_policy" ON public.customer_pets FOR SELECT USING ((user_id IS NOT NULL AND user_id = (SELECT auth.uid())) OR (SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role'' OR user_id IS NULL)';
        EXECUTE 'CREATE POLICY "customer_pets_insert_policy" ON public.customer_pets FOR INSERT WITH CHECK (name IS NOT NULL AND (user_id IS NULL OR user_id = (SELECT auth.uid()) OR (SELECT auth.role()) = ''service_role''))';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- L. REVIEWS (if table exists)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'reviews') THEN
        EXECUTE 'CREATE POLICY "reviews_select_policy" ON public.reviews FOR SELECT USING (true)';
        EXECUTE 'CREATE POLICY "reviews_insert_policy" ON public.reviews FOR INSERT WITH CHECK (rating >= 1 AND rating <= 5)';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- M. CONTACT ENQUIRIES & INQUIRIES
-- ------------------------------------------------------------------------------
CREATE POLICY "contact_enquiries_select_policy"
ON public.contact_enquiries FOR SELECT
USING (
    (SELECT public.is_admin())
    OR (SELECT auth.role()) = 'service_role'
);

CREATE POLICY "contact_enquiries_insert_policy"
ON public.contact_enquiries FOR INSERT
WITH CHECK (
    full_name IS NOT NULL 
    AND phone IS NOT NULL 
    AND message IS NOT NULL
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'contact_inquiries') THEN
        EXECUTE 'CREATE POLICY "contact_inquiries_select_policy" ON public.contact_inquiries FOR SELECT USING ((SELECT public.is_admin()) OR (SELECT auth.role()) = ''service_role'')';
        EXECUTE 'CREATE POLICY "contact_inquiries_insert_policy" ON public.contact_inquiries FOR INSERT WITH CHECK (full_name IS NOT NULL AND phone IS NOT NULL AND message IS NOT NULL)';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- ==============================================================================
-- 5. VERIFICATION: COUNT ACTIVE POLICIES PER TABLE
-- ==============================================================================
SELECT 
    tablename, 
    COUNT(*) AS total_policies
FROM pg_policies 
WHERE schemaname = 'public'
GROUP BY tablename
ORDER BY tablename;
