-- ==============================================================================
-- ALPHATAILS: ADMIN PORTAL SYNCHRONIZATION POLICIES
-- Target Project: Supabase (configured via env)
-- Enables bi-directional Admin operations (Price Updates, Stock Edits, Booking Updates)
-- ==============================================================================

-- 1. PRODUCTS: Allow Admin Portal to Update Prices, Stock, and Insert/Delete Items
DROP POLICY IF EXISTS "Public can view products" ON public.products;
CREATE POLICY "Public can view products" ON public.products FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin can update products" ON public.products;
CREATE POLICY "Admin can update products" ON public.products FOR UPDATE USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Admin can insert products" ON public.products;
CREATE POLICY "Admin can insert products" ON public.products FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Admin can delete products" ON public.products;
CREATE POLICY "Admin can delete products" ON public.products FOR DELETE USING (true);

-- 2. SERVICES: Allow Admin Portal to Update Clinic & Grooming Service Prices
DROP POLICY IF EXISTS "Public can view services" ON public.services;
CREATE POLICY "Public can view services" ON public.services FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin can update services" ON public.services;
CREATE POLICY "Admin can update services" ON public.services FOR UPDATE USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Admin can insert services" ON public.services;
CREATE POLICY "Admin can insert services" ON public.services FOR INSERT WITH CHECK (true);

-- 3. BOOKINGS: Allow Admin to View All Bookings and Update Booking Statuses
DROP POLICY IF EXISTS "Public can insert bookings" ON public.bookings;
CREATE POLICY "Public can insert bookings" ON public.bookings FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Admin and users can view bookings" ON public.bookings;
CREATE POLICY "Admin and users can view bookings" ON public.bookings FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin can update bookings" ON public.bookings;
CREATE POLICY "Admin can update bookings" ON public.bookings FOR UPDATE USING (true) WITH CHECK (true);

-- 4. DOCTOR CONSULTATIONS: Allow Admin to View All Visits and Update Status
DROP POLICY IF EXISTS "Public can insert doctor_consultations" ON public.doctor_consultations;
CREATE POLICY "Public can insert doctor_consultations" ON public.doctor_consultations FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Admin and users can view doctor_consultations" ON public.doctor_consultations;
CREATE POLICY "Admin and users can view doctor_consultations" ON public.doctor_consultations FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin can update doctor_consultations" ON public.doctor_consultations;
CREATE POLICY "Admin can update doctor_consultations" ON public.doctor_consultations FOR UPDATE USING (true) WITH CHECK (true);

-- 5. SHOP ORDERS: Allow Admin to View All Orders and Update Dispatch Status
DROP POLICY IF EXISTS "Public can insert shop_orders" ON public.shop_orders;
CREATE POLICY "Public can insert shop_orders" ON public.shop_orders FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Admin and users can view shop_orders" ON public.shop_orders;
CREATE POLICY "Admin and users can view shop_orders" ON public.shop_orders FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin can update shop_orders" ON public.shop_orders;
CREATE POLICY "Admin can update shop_orders" ON public.shop_orders FOR UPDATE USING (true) WITH CHECK (true);

-- 6. CONTACT ENQUIRIES: Allow Public Submission & Admin Review
DROP POLICY IF EXISTS "Public can submit contact_enquiries" ON public.contact_enquiries;
CREATE POLICY "Public can submit contact_enquiries" ON public.contact_enquiries FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Admin can view contact_enquiries" ON public.contact_enquiries;
CREATE POLICY "Admin can view contact_enquiries" ON public.contact_enquiries FOR SELECT USING (true);
