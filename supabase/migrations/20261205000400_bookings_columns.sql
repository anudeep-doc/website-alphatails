-- ==============================================================================
-- PART 1 (ADDITIVE & IDEMPOTENT): public.bookings payment & category columns,
-- UNIQUE(cashfree_order_id), slot capacity constraint (excluding explicit
-- service_category = 'Boarding'), configurable boarding capacity cap trigger,
-- and expiry-based Pending Payment cleanup.
-- ==============================================================================

ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS cashfree_order_id TEXT,
    ADD COLUMN IF NOT EXISTS payment_mode TEXT,
    ADD COLUMN IF NOT EXISTS service_price NUMERIC,
    ADD COLUMN IF NOT EXISTS amount_paid NUMERIC,
    ADD COLUMN IF NOT EXISTS service_category TEXT,
    ADD COLUMN IF NOT EXISTS order_expiry_time TIMESTAMPTZ;

-- Backfill service_category for any legacy rows that used the 'Boarding%' prefix
UPDATE public.bookings
SET service_category = 'Boarding'
WHERE service_category IS NULL
  AND (appointment_time LIKE 'Boarding%' OR LOWER(COALESCE(service_type, '')) LIKE '%boarding%');

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_cashfree_order_id_unique
    ON public.bookings (cashfree_order_id)
    WHERE cashfree_order_id IS NOT NULL;

DROP INDEX IF EXISTS public.idx_bookings_slot_capacity_unique;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_slot_capacity_unique
    ON public.bookings (appointment_date, appointment_time)
    WHERE status = 'Confirmed' AND service_category IS DISTINCT FROM 'Boarding';

-- Seed default configurable boarding capacity cap (10 confirmed pets/day)
INSERT INTO public.clinic_settings (setting_key, setting_value)
VALUES ('boarding_capacity', '{"max_per_day": 10}'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;

-- Enforce daily Boarding capacity cap at the database level on Confirmed rows.
-- Race-safe via pg_advisory_xact_lock on appointment_date.
-- Note: Capacity is enforced per check-in appointment_date; multi-day overlap
-- across intermediate nights is not tracked by this cap.
CREATE OR REPLACE FUNCTION public.enforce_boarding_capacity_cap()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    max_cap INTEGER := 10;
    current_count INTEGER := 0;
BEGIN
    IF NEW.status IS DISTINCT FROM 'Confirmed' OR NEW.service_category IS DISTINCT FROM 'Boarding' THEN
        RETURN NEW;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('boarding_cap:' || NEW.appointment_date::text));

    SELECT COALESCE(NULLIF((setting_value->>'max_per_day'), '')::INTEGER, 10)
    INTO max_cap
    FROM public.clinic_settings
    WHERE setting_key = 'boarding_capacity';

    IF max_cap IS NULL OR max_cap < 1 THEN
        max_cap := 10;
    END IF;

    SELECT COUNT(*)
    INTO current_count
    FROM public.bookings
    WHERE appointment_date = NEW.appointment_date
      AND status = 'Confirmed'
      AND service_category = 'Boarding'
      AND id IS DISTINCT FROM NEW.id;

    IF current_count >= max_cap THEN
        RAISE EXCEPTION 'boarding_capacity_reached: daily boarding cap (%) exceeded for %', max_cap, NEW.appointment_date
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_boarding_capacity_cap ON public.bookings;
CREATE TRIGGER trg_enforce_boarding_capacity_cap
    BEFORE INSERT OR UPDATE ON public.bookings
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_boarding_capacity_cap();

-- Mark stale Pending Payment bookings as Expired (never delete),
-- only after Cashfree order_expiry_time has passed (with retention fallback for legacy rows).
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
    SET status = 'Expired',
        updated_at = NOW()
    WHERE status = 'Pending Payment'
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
            'expire-stale-pending-bookings',
            '30 * * * *',
            'SELECT public.purge_stale_pending_bookings();'
        );
    END IF;
END
$$;
