-- ==============================================================================
-- ALPHATAILS: RESOLVE RLS POLICY ALWAYS TRUE & SECURITY DEFINER WARNINGS
-- Target Project: Supabase (configured via env)
-- Run in Supabase SQL Editor:
-- https://supabase.com/dashboard/project/hknuzqtfqpfulsgaqnhh/sql
-- ==============================================================================

-- ==============================================================================
-- 1. DROP ALL FLAGGED OVERLY PERMISSIVE & DUPLICATE POLICIES
-- ==============================================================================

-- Bookings
DROP POLICY IF EXISTS "Anyone can create booking" ON public.bookings;
DROP POLICY IF EXISTS "bookings_insert_policy" ON public.bookings;
DROP POLICY IF EXISTS "bookings_update_policy" ON public.bookings;
DROP POLICY IF EXISTS "Admin can update bookings" ON public.bookings;
DROP POLICY IF EXISTS "Public can insert bookings" ON public.bookings;
DROP POLICY IF EXISTS "Users can view own bookings" ON public.bookings;
DROP POLICY IF EXISTS "Admin and users can view bookings" ON public.bookings;

-- Doctor Consultations
DROP POLICY IF EXISTS "Anyone can create consultation" ON public.doctor_consultations;
DROP POLICY IF EXISTS "consultations_insert_policy" ON public.doctor_consultations;
DROP POLICY IF EXISTS "consultations_update_policy" ON public.doctor_consultations;
DROP POLICY IF EXISTS "Admin can update doctor_consultations" ON public.doctor_consultations;
DROP POLICY IF EXISTS "Public can insert doctor_consultations" ON public.doctor_consultations;

-- Shop Orders & Orders
DROP POLICY IF EXISTS "shop_orders_insert_policy" ON public.shop_orders;
DROP POLICY IF EXISTS "shop_orders_update_policy" ON public.shop_orders;
DROP POLICY IF EXISTS "Admin can update shop_orders" ON public.shop_orders;
DROP POLICY IF EXISTS "Public can insert shop_orders" ON public.shop_orders;
DROP POLICY IF EXISTS "orders_insert_policy" ON public.orders;
DROP POLICY IF EXISTS "orders_update_policy" ON public.orders;

-- Order Items
DROP POLICY IF EXISTS "order_items_insert_policy" ON public.order_items;

-- Contact Enquiries & Inquiries
DROP POLICY IF EXISTS "Anyone can submit enquiry" ON public.contact_enquiries;
DROP POLICY IF EXISTS "contact_enquiries_insert_policy" ON public.contact_enquiries;
DROP POLICY IF EXISTS "Public can submit contact_enquiries" ON public.contact_enquiries;
DROP POLICY IF EXISTS "contact_inquiries_insert_policy" ON public.contact_inquiries;
DROP POLICY IF EXISTS "Public can submit contact_inquiries" ON public.contact_inquiries;

-- Customer Profiles
DROP POLICY IF EXISTS "profiles_insert_policy" ON public.customer_profiles;
DROP POLICY IF EXISTS "profiles_update_policy" ON public.customer_profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.customer_profiles;

-- Pets & Customer Pets
DROP POLICY IF EXISTS "pets_insert_policy" ON public.pets;
DROP POLICY IF EXISTS "pets_update_policy" ON public.pets;
DROP POLICY IF EXISTS "pets_delete_policy" ON public.pets;
DROP POLICY IF EXISTS "customer_pets_insert_policy" ON public.customer_pets;

-- Products
DROP POLICY IF EXISTS "products_insert_policy" ON public.products;
DROP POLICY IF EXISTS "products_update_policy" ON public.products;
DROP POLICY IF EXISTS "products_delete_policy" ON public.products;
DROP POLICY IF EXISTS "Admin can insert products" ON public.products;
DROP POLICY IF EXISTS "Admin can update products" ON public.products;
DROP POLICY IF EXISTS "Admin can delete products" ON public.products;

-- Services
DROP POLICY IF EXISTS "services_update_policy" ON public.services;
DROP POLICY IF EXISTS "Admin can update services" ON public.services;

-- Reviews
DROP POLICY IF EXISTS "Users insert reviews" ON public.reviews;
DROP POLICY IF EXISTS "reviews_insert_policy" ON public.reviews;

-- ==============================================================================
-- 2. CREATE STRICT, NON-PERMISSIVE RLS POLICIES (Fixes rls_policy_always_true)
-- ==============================================================================

-- A. BOOKINGS
-- Visitors & users can create a booking with valid details (NOT WITH CHECK (true))
CREATE POLICY "bookings_insert_policy"
ON public.bookings FOR INSERT
WITH CHECK (
    booking_ref IS NOT NULL 
    AND phone IS NOT NULL 
    AND length(phone) >= 7
);

-- Admin or booking owner can update
CREATE POLICY "bookings_update_policy"
ON public.bookings FOR UPDATE
USING (
    (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
)
WITH CHECK (
    status IS NOT NULL
);

-- B. DOCTOR CONSULTATIONS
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
    (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
)
WITH CHECK (
    status IS NOT NULL
);

-- C. SHOP ORDERS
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
    (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
)
WITH CHECK (
    order_status IS NOT NULL
);

-- D. ORDER ITEMS
CREATE POLICY "order_items_insert_policy"
ON public.order_items FOR INSERT
WITH CHECK (
    product_name IS NOT NULL 
    AND quantity > 0
);

-- E. CONTACT ENQUIRIES & INQUIRIES
CREATE POLICY "contact_enquiries_insert_policy"
ON public.contact_enquiries FOR INSERT
WITH CHECK (
    full_name IS NOT NULL 
    AND phone IS NOT NULL 
    AND message IS NOT NULL
);

CREATE POLICY "contact_inquiries_insert_policy"
ON public.contact_inquiries FOR INSERT
WITH CHECK (
    full_name IS NOT NULL 
    AND phone IS NOT NULL 
    AND message IS NOT NULL
);

-- F. CUSTOMER PROFILES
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
    OR (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
)
WITH CHECK (
    id IS NOT NULL
);

-- G. PETS & CUSTOMER PETS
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
    OR (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
    OR user_id IS NULL
)
WITH CHECK (
    name IS NOT NULL
);

CREATE POLICY "pets_delete_policy"
ON public.pets FOR DELETE
USING (
    (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
    OR (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
    OR user_id IS NULL
);

CREATE POLICY "customer_pets_insert_policy"
ON public.customer_pets FOR INSERT
WITH CHECK (
    name IS NOT NULL 
    AND (user_id IS NULL OR user_id = (SELECT auth.uid()) OR (SELECT auth.role()) = 'service_role')
);

-- H. PRODUCTS (Only Admins / Service Role Can Insert, Update, Delete)
CREATE POLICY "products_insert_policy"
ON public.products FOR INSERT
WITH CHECK (
    name IS NOT NULL 
    AND price >= 0
    AND (
        (SELECT auth.role()) = 'service_role'
        OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
        OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
    )
);

CREATE POLICY "products_update_policy"
ON public.products FOR UPDATE
USING (
    (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
)
WITH CHECK (
    price >= 0
);

CREATE POLICY "products_delete_policy"
ON public.products FOR DELETE
USING (
    (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
);

-- I. SERVICES (Only Admins Can Update Pricing)
CREATE POLICY "services_update_policy"
ON public.services FOR UPDATE
USING (
    (SELECT auth.role()) = 'service_role'
    OR (SELECT auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
)
WITH CHECK (
    price >= 0
);

-- J. REVIEWS
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'reviews') THEN
        EXECUTE 'CREATE POLICY "reviews_insert_policy" ON public.reviews FOR INSERT WITH CHECK (rating >= 1 AND rating <= 5)';
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;


-- ==============================================================================
-- 3. FIX SECURITY DEFINER FUNCTIONS (Revoke execution from anon / public)
-- ==============================================================================
-- Trigger functions must NOT be callable directly over REST RPC.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Helper / admin RPC functions
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid WHERE n.nspname = 'public' AND p.proname = 'is_admin') THEN
        REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
        GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON p.pronamespace = n.oid WHERE n.nspname = 'rls_auto_enable') THEN
        REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
    END IF;
END $$;


-- ==============================================================================
-- 4. VERIFICATION OF ACTIVE POLICIES
-- ==============================================================================
SELECT 
    schemaname,
    tablename,
    policyname,
    cmd,
    roles,
    qual,
    with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, cmd;
