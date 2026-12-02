-- Prevent two customers from booking the same active date + time slot simultaneously
CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_unique_active_slot
ON public.bookings (appointment_date, appointment_time)
WHERE status <> 'Cancelled';
