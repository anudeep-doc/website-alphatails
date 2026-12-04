-- ==============================================================================
-- ALPHATAILS: LOCK DOWN public.shop_orders RLS (Server-Side Order Creation Only)
-- Customers can only SELECT their own orders (user_id = auth.uid()).
-- Only service_role (create-order / verify-order / webhook / refund) can INSERT,
-- UPDATE, or DELETE shop_orders rows.
-- ==============================================================================

ALTER TABLE public.shop_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shop_orders_insert_policy" ON public.shop_orders;
DROP POLICY IF EXISTS "shop_orders_public_insert" ON public.shop_orders;
DROP POLICY IF EXISTS "shop_orders_auth_insert" ON public.shop_orders;
DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public.shop_orders;
DROP POLICY IF EXISTS "Enable insert for all users" ON public.shop_orders;
DROP POLICY IF EXISTS "shop_orders_update_policy" ON public.shop_orders;
DROP POLICY IF EXISTS "shop_orders_auth_update" ON public.shop_orders;
DROP POLICY IF EXISTS "shop_orders_delete_policy" ON public.shop_orders;
DROP POLICY IF EXISTS "shop_orders_select_own" ON public.shop_orders;
DROP POLICY IF EXISTS "shop_orders_service_role_all" ON public.shop_orders;

CREATE POLICY "shop_orders_select_own"
ON public.shop_orders
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

CREATE POLICY "shop_orders_service_role_all"
ON public.shop_orders
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

REVOKE INSERT, UPDATE, DELETE ON public.shop_orders FROM anon, authenticated;
