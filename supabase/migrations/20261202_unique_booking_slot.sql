-- 1. Cancel older/duplicate active test bookings for the same (appointment_date, appointment_time), keeping the earliest booking
WITH ranked AS (
    SELECT
        id,
        ROW_NUMBER() OVER (
            PARTITION BY appointment_date, appointment_time
            ORDER BY created_at ASC, id ASC
        ) AS rn
    FROM public.bookings
    WHERE status <> 'Cancelled'
)
UPDATE public.bookings b
SET status = 'Cancelled'
FROM ranked r
WHERE b.id = r.id
  AND r.rn > 1;

-- 2. Prevent two customers from booking the same active date + time slot simultaneously
CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_unique_active_slot
ON public.bookings (appointment_date, appointment_time)
WHERE status <> 'Cancelled';
