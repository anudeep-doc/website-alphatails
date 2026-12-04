-- ==============================================================================
-- ALPHATAILS: LOCK DOWN public.shop_orders RLS (Server-Side Order Creation Only)
-- Customers can only SELECT their own orders (user_id = auth.uid()).
-- Only service_role (create-order / verify-order / webhook / refund / orders)
-- can INSERT, UPDATE, or DELETE shop_orders rows.
-- ==============================================================================

ALTER TABLE public.shop_orders
    ADD COLUMN IF NOT EXISTS cashfree_order_id TEXT,
    ADD COLUMN IF NOT EXISTS order_sms_sent BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_orders_cashfree_order_id_unique
    ON public.shop_orders (cashfree_order_id)
    WHERE cashfree_order_id IS NOT NULL;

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

-- Purge/expire stale Pending Payment orders older than 24h (schedule via pg_cron:
--   SELECT cron.schedule('expire-stale-pending-orders', '15 * * * *', $$SELECT public.purge_stale_pending_orders();$$);
-- )
CREATE OR REPLACE FUNCTION public.purge_stale_pending_orders(retention INTERVAL DEFAULT INTERVAL '24 hours')
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    affected_count INTEGER;
BEGIN
    UPDATE public.shop_orders
    SET order_status = 'Expired',
        payment_status = 'Expired',
        updated_at = NOW()
    WHERE payment_status = 'Pending'
      AND order_status = 'Pending Payment'
      AND created_at < NOW() - retention;
    GET DIAGNOSTICS affected_count = ROW_COUNT;
    RETURN affected_count;
END;
$$;
