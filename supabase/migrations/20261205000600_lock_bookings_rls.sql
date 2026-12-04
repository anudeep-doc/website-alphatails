-- ==============================================================================
-- PART 2 (RLS LOCK & REVOKE): Lock down public.bookings to server-side writes.
-- Customers can only SELECT their own bookings (auth.uid() = user_id).
-- Only service_role (/api/bookings, /api/payments/create-order, /api/slots)
-- can INSERT, UPDATE, or DELETE bookings rows.
-- ==============================================================================

ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can insert bookings" ON public.bookings;
DROP POLICY IF EXISTS "Anyone can create booking" ON public.bookings;
DROP POLICY IF EXISTS "bookings_insert_policy" ON public.bookings;
DROP POLICY IF EXISTS "bookings_update_policy" ON public.bookings;
DROP POLICY IF EXISTS "Admin can update bookings" ON public.bookings;
DROP POLICY IF EXISTS "Admin and users can view bookings" ON public.bookings;
DROP POLICY IF EXISTS "Users can view own bookings" ON public.bookings;
DROP POLICY IF EXISTS "bookings_select_own" ON public.bookings;
DROP POLICY IF EXISTS "bookings_service_role_all" ON public.bookings;

CREATE POLICY "bookings_select_own"
ON public.bookings
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "bookings_service_role_all"
ON public.bookings
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

REVOKE INSERT, UPDATE, DELETE ON public.bookings FROM anon, authenticated;
