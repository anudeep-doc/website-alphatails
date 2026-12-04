-- Remove legacy Day & Overnight Boarding row
DELETE FROM public.services
WHERE LOWER(category) = 'boarding'
  AND LOWER(name) = 'day & overnight boarding';

-- Move Anal Gland Expression under Spa and seed Boarding per-day services for Admin pricing management
UPDATE public.services
SET category = 'Spa'
WHERE category = 'Hygiene' AND LOWER(name) LIKE '%anal gland%';

INSERT INTO public.services (category, name, description, price, duration_minutes, is_active)
SELECT v.category, v.name, v.description, v.price, v.duration_minutes, true
FROM (
    VALUES
        ('Boarding', 'Dog Boarding - Small Breed (Per Day)', 'Comfortable climate-controlled stay with scheduled meals and supervision.', 599.00, 1440),
        ('Boarding', 'Dog Boarding - Large Breed (Per Day)', 'Spacious kennel stay with scheduled meals, walks, and supervision.', 799.00, 1440),
        ('Boarding', 'Cat Boarding (Per Day)', 'Quiet, cozy cat condo stay with scheduled meals and litter care.', 499.00, 1440)
) AS v(category, name, description, price, duration_minutes)
WHERE NOT EXISTS (
    SELECT 1 FROM public.services s
    WHERE LOWER(s.category) = 'boarding' AND LOWER(s.name) = LOWER(v.name)
);
