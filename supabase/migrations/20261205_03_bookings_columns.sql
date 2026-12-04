-- ==============================================================================
-- PART 1 (ADDITIVE): public.bookings payment columns, UNIQUE(cashfree_order_id),
-- slot capacity constraint (excluding multi-pet Boarding), and stale Pending purge.
-- ==============================================================================

ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS cashfree_order_id TEXT,
    ADD COLUMN IF NOT EXISTS payment_mode TEXT,
    ADD COLUMN IF NOT EXISTS service_price NUMERIC,
    ADD COLUMN IF NOT EXISTS amount_paid NUMERIC;

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_cashfree_order_id_unique
    ON public.bookings (cashfree_order_id)
    WHERE cashfree_order_id IS NOT NULL;

DROP INDEX IF EXISTS public.idx_bookings_slot_capacity_unique;
CREATE UNIQUE INDEX idx_bookings_slot_capacity_unique
    ON public.bookings (appointment_date, appointment_time)
    WHERE status = 'Confirmed' AND appointment_time NOT LIKE 'Boarding%';

CREATE OR REPLACE FUNCTION public.purge_stale_pending_bookings(retention INTERVAL DEFAULT INTERVAL '24 hours')
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    affected_count INTEGER;
BEGIN
    UPDATE public.bookings
    SET status = 'Expired'
    WHERE status = 'Pending Payment'
      AND created_at < NOW() - retention;
    GET DIAGNOSTICS affected_count = ROW_COUNT;
    RETURN affected_count;
END;
$$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.schedule(
            'expire-stale-pending-bookings',
            '30 * * * *',
            'SELECT public.purge_stale_pending_bookings();'
        );
    END IF;
END
$$;
