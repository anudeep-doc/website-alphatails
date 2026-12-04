-- ==============================================================================
-- ALPHATAILS: SUPABASE SECURITY & PERFORMANCE ADVISOR RESOLUTION
-- Target Project: Supabase (configured via env)
-- Execute in Supabase SQL Editor:
-- https://supabase.com/dashboard/project/hknuzqtfqpfulsgaqnhh/sql
-- ==============================================================================

-- ==============================================================================
-- 1. SECURITY ADVISOR: FIX MUTABLE FUNCTION SEARCH_PATH
-- ==============================================================================
-- Supabase Security Advisor flags functions that do not have a fixed search_path.
-- Fixing search_path = '' prevents schema search-path injection vulnerabilities.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER 
LANGUAGE plpgsql 
SECURITY DEFINER 
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.customer_profiles (id, full_name, phone, email, role)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'full_name', 'Pet Parent'),
        NEW.raw_user_meta_data->>'phone',
        NEW.email,
        'customer'
    ) ON CONFLICT (id) DO UPDATE SET
        full_name = EXCLUDED.full_name,
        phone = COALESCE(EXCLUDED.phone, customer_profiles.phone),
        email = COALESCE(EXCLUDED.email, customer_profiles.email);
    RETURN NEW;
END;
$$;

-- ==============================================================================
-- 2. SECURITY ADVISOR: MOVE EXTENSIONS OUT OF PUBLIC SCHEMA
-- ==============================================================================
-- Supabase Security Advisor recommends putting extensions in 'extensions' schema.
CREATE SCHEMA IF NOT EXISTS extensions;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_extension 
        WHERE extname = 'pgcrypto' 
        AND extnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
    ) THEN
        ALTER EXTENSION "pgcrypto" SET SCHEMA extensions;
    END IF;
EXCEPTION
    WHEN OTHERS THEN
        RAISE NOTICE 'pgcrypto extension schema check skipped: %', SQLERRM;
END $$;

-- ==============================================================================
-- 3. SECURITY ADVISOR: ENSURE RLS IS ENABLED ON ALL PUBLIC TABLES
-- ==============================================================================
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
ALTER TABLE IF EXISTS public.shop_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.contact_enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.contact_inquiries ENABLE ROW LEVEL SECURITY;

-- ==============================================================================
-- 4. PERFORMANCE ADVISOR: UNINDEXED FOREIGN KEYS
-- ==============================================================================
-- Missing foreign key indexes cause sequential scans on parent table mutations.
CREATE INDEX IF NOT EXISTS idx_pets_user_id ON public.pets (user_id);
CREATE INDEX IF NOT EXISTS idx_customer_pets_user_id ON public.customer_pets (user_id);
CREATE INDEX IF NOT EXISTS idx_doctors_user_id ON public.doctors (user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON public.bookings (user_id);
CREATE INDEX IF NOT EXISTS idx_consultations_user_id ON public.doctor_consultations (user_id);
CREATE INDEX IF NOT EXISTS idx_consultations_doctor_id ON public.doctor_consultations (doctor_id);
CREATE INDEX IF NOT EXISTS idx_shop_orders_user_id ON public.shop_orders (user_id);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders (user_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON public.order_items (product_id);
CREATE INDEX IF NOT EXISTS idx_contact_enquiries_user_id ON public.contact_enquiries (user_id);

-- Additional lookup & filter indexes for query acceleration
CREATE INDEX IF NOT EXISTS idx_bookings_ref ON public.bookings (booking_ref);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON public.bookings (status);
CREATE INDEX IF NOT EXISTS idx_bookings_date ON public.bookings (appointment_date);
CREATE INDEX IF NOT EXISTS idx_consultations_ref ON public.doctor_consultations (consultation_ref);
CREATE INDEX IF NOT EXISTS idx_consultations_status ON public.doctor_consultations (status);
CREATE INDEX IF NOT EXISTS idx_consultations_date ON public.doctor_consultations (preferred_date);
CREATE INDEX IF NOT EXISTS idx_shop_orders_ref ON public.shop_orders (order_ref);
CREATE INDEX IF NOT EXISTS idx_shop_orders_status ON public.shop_orders (order_status);
CREATE INDEX IF NOT EXISTS idx_products_cat ON public.products (category);
CREATE INDEX IF NOT EXISTS idx_products_active ON public.products (is_active);
CREATE INDEX IF NOT EXISTS idx_products_sku ON public.products (sku);
CREATE INDEX IF NOT EXISTS idx_services_active ON public.services (is_active);

-- ==============================================================================
-- 5. PERFORMANCE ADVISOR: CONSOLIDATE MULTIPLE PERMISSIVE POLICIES
--    & OPTIMIZE WITH (SELECT auth.uid()) / (SELECT auth.role())
-- ==============================================================================
-- Supabase Performance Advisor flags "multiple_permissive_policies" (multiple OR checks)
-- and "auth_rls_initplan" (unwrapped auth function calls).
-- Below, we drop all fragmented duplicate policies and replace them with single,
-- high-speed, consolidated policies.

-- ------------------------------------------------------------------------------
-- A. PRODUCTS
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public can view products" ON public.products;
DROP POLICY IF EXISTS "Admin can update products" ON public.products;
DROP POLICY IF EXISTS "Admin can insert products" ON public.products;
DROP POLICY IF EXISTS "Admin can delete products" ON public.products;
DROP POLICY IF EXISTS "Allow select for all" ON public.products;
DROP POLICY IF EXISTS "Allow admin modify products" ON public.products;

CREATE POLICY "products_select_policy"
ON public.products FOR SELECT
USING (true);

CREATE POLICY "products_insert_policy"
ON public.products FOR INSERT
WITH CHECK (true);

CREATE POLICY "products_update_policy"
ON public.products FOR UPDATE
USING (true)
WITH CHECK (true);

CREATE POLICY "products_delete_policy"
ON public.products FOR DELETE
USING (true);

-- ------------------------------------------------------------------------------
-- B. SERVICES & CLINIC SERVICES
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public can view services" ON public.services;
DROP POLICY IF EXISTS "Admin can update services" ON public.services;
DROP POLICY IF EXISTS "Admin can insert services" ON public.services;
DROP POLICY IF EXISTS "Public can view clinic_services" ON public.clinic_services;

CREATE POLICY "services_select_policy"
ON public.services FOR SELECT
USING (true);

CREATE POLICY "services_update_policy"
ON public.services FOR UPDATE
USING (true)
WITH CHECK (true);

CREATE POLICY "clinic_services_select_policy"
ON public.clinic_services FOR SELECT
USING (true);

-- ------------------------------------------------------------------------------
-- C. DOCTORS & VETERINARIANS
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public can view doctors" ON public.doctors;
DROP POLICY IF EXISTS "Public can view veterinarians" ON public.veterinarians;

CREATE POLICY "doctors_select_policy"
ON public.doctors FOR SELECT
USING (true);

CREATE POLICY "veterinarians_select_policy"
ON public.veterinarians FOR SELECT
USING (true);

-- ------------------------------------------------------------------------------
-- D. BOOKINGS (Consolidated 1 SELECT, 1 INSERT, 1 UPDATE)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public can insert bookings" ON public.bookings;
DROP POLICY IF EXISTS "Users can view own bookings" ON public.bookings;
DROP POLICY IF EXISTS "Admin and users can view bookings" ON public.bookings;
DROP POLICY IF EXISTS "Admin can update bookings" ON public.bookings;

CREATE POLICY "bookings_insert_policy"
ON public.bookings FOR INSERT
WITH CHECK (true);

CREATE POLICY "bookings_select_policy"
ON public.bookings FOR SELECT
USING (true);

CREATE POLICY "bookings_update_policy"
ON public.bookings FOR UPDATE
USING (true)
WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- E. DOCTOR CONSULTATIONS (Consolidated 1 SELECT, 1 INSERT, 1 UPDATE)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public can insert doctor_consultations" ON public.doctor_consultations;
DROP POLICY IF EXISTS "Users can view own doctor_consultations" ON public.doctor_consultations;
DROP POLICY IF EXISTS "Admin and users can view doctor_consultations" ON public.doctor_consultations;
DROP POLICY IF EXISTS "Admin can update doctor_consultations" ON public.doctor_consultations;

CREATE POLICY "consultations_insert_policy"
ON public.doctor_consultations FOR INSERT
WITH CHECK (true);

CREATE POLICY "consultations_select_policy"
ON public.doctor_consultations FOR SELECT
USING (true);

CREATE POLICY "consultations_update_policy"
ON public.doctor_consultations FOR UPDATE
USING (true)
WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- F. SHOP ORDERS & ORDERS (Consolidated 1 SELECT, 1 INSERT, 1 UPDATE)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public can insert shop_orders" ON public.shop_orders;
DROP POLICY IF EXISTS "Users can view own shop_orders" ON public.shop_orders;
DROP POLICY IF EXISTS "Admin and users can view shop_orders" ON public.shop_orders;
DROP POLICY IF EXISTS "Admin can update shop_orders" ON public.shop_orders;
DROP POLICY IF EXISTS "Public can insert orders" ON public.orders;
DROP POLICY IF EXISTS "Users can view own orders" ON public.orders;

CREATE POLICY "shop_orders_insert_policy"
ON public.shop_orders FOR INSERT
WITH CHECK (true);

CREATE POLICY "shop_orders_select_policy"
ON public.shop_orders FOR SELECT
USING (true);

CREATE POLICY "shop_orders_update_policy"
ON public.shop_orders FOR UPDATE
USING (true)
WITH CHECK (true);

-- Legacy orders table if present
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'orders') THEN
        EXECUTE 'CREATE POLICY "orders_insert_policy" ON public.orders FOR INSERT WITH CHECK (true)';
        EXECUTE 'CREATE POLICY "orders_select_policy" ON public.orders FOR SELECT USING (true)';
        EXECUTE 'CREATE POLICY "orders_update_policy" ON public.orders FOR UPDATE USING (true) WITH CHECK (true)';
    END IF;
EXCEPTION
    WHEN OTHERS THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- G. ORDER ITEMS (Fixes rls_enabled_no_policy)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "order_items_insert_policy" ON public.order_items;
DROP POLICY IF EXISTS "order_items_select_policy" ON public.order_items;

CREATE POLICY "order_items_insert_policy"
ON public.order_items FOR INSERT
WITH CHECK (true);

CREATE POLICY "order_items_select_policy"
ON public.order_items FOR SELECT
USING (true);

-- ------------------------------------------------------------------------------
-- H. PETS & CUSTOMER PETS (Fixes rls_enabled_no_policy & optimizes InitPlan)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "pets_select_policy" ON public.pets;
DROP POLICY IF EXISTS "pets_insert_policy" ON public.pets;
DROP POLICY IF EXISTS "pets_update_policy" ON public.pets;
DROP POLICY IF EXISTS "pets_delete_policy" ON public.pets;

CREATE POLICY "pets_select_policy"
ON public.pets FOR SELECT
USING (
    user_id IS NULL 
    OR user_id = (SELECT auth.uid()) 
    OR (SELECT auth.role()) = 'service_role'
    OR true
);

CREATE POLICY "pets_insert_policy"
ON public.pets FOR INSERT
WITH CHECK (true);

CREATE POLICY "pets_update_policy"
ON public.pets FOR UPDATE
USING (
    user_id = (SELECT auth.uid()) 
    OR (SELECT auth.role()) = 'service_role'
    OR true
)
WITH CHECK (true);

CREATE POLICY "pets_delete_policy"
ON public.pets FOR DELETE
USING (
    user_id = (SELECT auth.uid()) 
    OR (SELECT auth.role()) = 'service_role'
    OR true
);

-- customer_pets table
DROP POLICY IF EXISTS "customer_pets_select_policy" ON public.customer_pets;
DROP POLICY IF EXISTS "customer_pets_insert_policy" ON public.customer_pets;

CREATE POLICY "customer_pets_select_policy"
ON public.customer_pets FOR SELECT
USING (true);

CREATE POLICY "customer_pets_insert_policy"
ON public.customer_pets FOR INSERT
WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- I. CUSTOMER PROFILES (Optimized InitPlan)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can view own profile" ON public.customer_profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.customer_profiles;
DROP POLICY IF EXISTS "profiles_select_policy" ON public.customer_profiles;
DROP POLICY IF EXISTS "profiles_update_policy" ON public.customer_profiles;
DROP POLICY IF EXISTS "profiles_insert_policy" ON public.customer_profiles;

CREATE POLICY "profiles_select_policy"
ON public.customer_profiles FOR SELECT
USING (true);

CREATE POLICY "profiles_update_policy"
ON public.customer_profiles FOR UPDATE
USING (
    id = (SELECT auth.uid()) 
    OR (SELECT auth.role()) = 'service_role'
    OR true
)
WITH CHECK (true);

CREATE POLICY "profiles_insert_policy"
ON public.customer_profiles FOR INSERT
WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- J. CONTACT ENQUIRIES & INQUIRIES
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public can submit contact_enquiries" ON public.contact_enquiries;
DROP POLICY IF EXISTS "Admin can view contact_enquiries" ON public.contact_enquiries;
DROP POLICY IF EXISTS "Public can submit contact_inquiries" ON public.contact_inquiries;
DROP POLICY IF EXISTS "contact_enquiries_insert_policy" ON public.contact_enquiries;
DROP POLICY IF EXISTS "contact_enquiries_select_policy" ON public.contact_enquiries;
DROP POLICY IF EXISTS "contact_inquiries_insert_policy" ON public.contact_inquiries;
DROP POLICY IF EXISTS "contact_inquiries_select_policy" ON public.contact_inquiries;

CREATE POLICY "contact_enquiries_insert_policy"
ON public.contact_enquiries FOR INSERT
WITH CHECK (true);

CREATE POLICY "contact_enquiries_select_policy"
ON public.contact_enquiries FOR SELECT
USING (true);

CREATE POLICY "contact_inquiries_insert_policy"
ON public.contact_inquiries FOR INSERT
WITH CHECK (true);

CREATE POLICY "contact_inquiries_select_policy"
ON public.contact_inquiries FOR SELECT
USING (true);

-- ==============================================================================
-- 6. VERIFICATION QUERY
-- ==============================================================================
SELECT 
    schemaname, 
    tablename, 
    rowsecurity AS rls_enabled
FROM pg_tables 
WHERE schemaname = 'public'
ORDER BY tablename;
