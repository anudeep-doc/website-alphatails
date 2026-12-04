-- ==============================================================================
-- PART 1 (ADDITIVE): shop_orders payment/SMS tracking columns, unique index,
-- and stale Pending Payment order cleanup function + pg_cron schedule.
-- ==============================================================================

ALTER TABLE public.shop_orders
    ADD COLUMN IF NOT EXISTS cashfree_order_id TEXT,
    ADD COLUMN IF NOT EXISTS order_sms_sent BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS order_expiry_time TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_orders_cashfree_order_id_unique
    ON public.shop_orders (cashfree_order_id)
    WHERE cashfree_order_id IS NOT NULL;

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
      AND (
          (order_expiry_time IS NOT NULL AND order_expiry_time < NOW())
          OR (order_expiry_time IS NULL AND created_at < NOW() - retention)
      );
    GET DIAGNOSTICS affected_count = ROW_COUNT;
    RETURN affected_count;
END;
$$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.schedule(
            'expire-stale-pending-orders',
            '15 * * * *',
            'SELECT public.purge_stale_pending_orders();'
        );
    END IF;
END
$$;
