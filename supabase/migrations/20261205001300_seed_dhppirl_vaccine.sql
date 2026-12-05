-- ============================================================================
-- Migration: Seed DHPPI+RL(Combined Vaccine) under Dog Vaccination
-- ============================================================================

INSERT INTO public.services (category, name, description, price, base_price, duration_minutes, is_active)
SELECT
    'Vaccination',
    'Dog Vaccination - DHPPI+RL(Combined Vaccine)',
    'Combined DHPPi+RL core vaccination for dogs.',
    1499.00,
    1499.00,
    20,
    true
WHERE NOT EXISTS (
    SELECT 1
    FROM public.services
    WHERE lower(category) = 'vaccination'
      AND lower(name) = 'dog vaccination - dhppi+rl(combined vaccine)'
);
