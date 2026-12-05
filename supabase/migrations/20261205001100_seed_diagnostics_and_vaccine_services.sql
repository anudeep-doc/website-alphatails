-- ==============================================================================
-- ALPHATAILS: SEED DIAGNOSTICS, DHPPi+RL VACCINE, & CAT TICK SPOT-ON SERVICES
-- Ensures server-side pricing in /api/payments/create-order matches UI packages.
-- ==============================================================================

UPDATE public.services
SET name = 'Cat Anti-Tick Safe Bath & Spot-On'
WHERE LOWER(category) = 'tick treatment'
  AND LOWER(name) LIKE '%cat%'
  AND LOWER(name) LIKE '%spray%';

INSERT INTO public.services (category, name, description, price, duration_minutes, is_active)
SELECT v.category, v.name, v.description, v.price, v.duration_minutes, true
FROM (
    VALUES
        ('Tick Treatment', 'Cat Anti-Tick Safe Bath & Spot-On', 'Gentle feline-safe anti-tick bath and spot-on treatment.', 350.00, 45),
        ('Vaccination', 'DHPPi + RL (Combined Vaccine)', 'Combined core canine vaccination (DHPPi + Rabies + Leptospirosis).', 1499.00, 30),
        ('Diagnostics', 'CBC', 'Complete Blood Count diagnostic panel.', 499.00, 30),
        ('Diagnostics', 'LFT', 'Liver Function Test diagnostic panel.', 699.00, 30),
        ('Diagnostics', 'KFT', 'Kidney Function Test diagnostic panel.', 699.00, 30),
        ('Diagnostics', 'LP', 'Lipid / Diagnostic LP panel.', 599.00, 30),
        ('Diagnostics', 'Total Profile', 'Comprehensive full blood & organ profile.', 1499.00, 45),
        ('Diagnostics', 'Ultrasonography', 'Veterinary abdominal/thoracic ultrasound scan.', 1299.00, 45),
        ('Diagnostics', 'X-Ray', 'Digital veterinary X-Ray imaging.', 799.00, 30)
) AS v(category, name, description, price, duration_minutes)
WHERE NOT EXISTS (
    SELECT 1 FROM public.services s
    WHERE LOWER(s.category) = LOWER(v.category) AND LOWER(s.name) = LOWER(v.name)
);
