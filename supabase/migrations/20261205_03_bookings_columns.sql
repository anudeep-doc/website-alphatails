-- ==============================================================================
-- PART 1 (ADDITIVE): public.bookings payment columns, UNIQUE(cashfree_order_id),
-- and unique slot capacity constraint for Confirmed bookings.
-- ==============================================================================

ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS cashfree_order_id TEXT,
    ADD COLUMN IF NOT EXISTS payment_mode TEXT,
    ADD COLUMN IF NOT EXISTS service_price NUMERIC,
    ADD COLUMN IF NOT EXISTS amount_paid NUMERIC;

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_cashfree_order_id_unique
    ON public.bookings (cashfree_order_id)
    WHERE cashfree_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_slot_capacity_unique
    ON public.bookings (appointment_date, appointment_time)
    WHERE status = 'Confirmed';
