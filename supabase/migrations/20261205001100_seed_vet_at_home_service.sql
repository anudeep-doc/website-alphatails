-- ==============================================================================
-- ALPHATAILS: SEED VET AT HOME VISIT SERVICE
-- Allows Admin to manage Vet at Home pricing in public.services, synced live
-- to booking.js and server-side Cashfree billing in /api/payments/create-order.
-- ==============================================================================

INSERT INTO public.services (category, name, description, price, duration_minutes, is_active)
SELECT 'Vet at Home', 'Vet at Home Visit', 'Licensed veterinarian doorstep consultation and health checkup.', 399.00, 45, true
WHERE NOT EXISTS (
    SELECT 1 FROM public.services s
    WHERE LOWER(s.name) LIKE '%vet at home%'
);
