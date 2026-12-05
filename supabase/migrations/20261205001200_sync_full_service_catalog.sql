-- ============================================================================
-- Migration: Replace Tick Treatment with Diagnostics & sync full 56-service catalog
-- Ensures Admin Service Pricing has 1-to-1 coverage with customer booking.html/js
-- ============================================================================

-- 1. Deactivate removed Tick Treatment (De-tick) services
UPDATE public.services
SET is_active = false
WHERE lower(category) = 'tick treatment';

-- 2. Deactivate superseded generic placeholder rows replaced by exact granular services
UPDATE public.services
SET is_active = false
WHERE (lower(category) = 'deworming' AND lower(name) IN (
    'puppy / kitten single deworming dose',
    'adult dog / cat broad-spectrum deworming'
))
OR (lower(category) = 'vaccination' AND lower(name) IN (
    '7-in-1 / 9-in-1 annual booster vaccine',
    'anti-rabies primary / booster dose'
))
OR (lower(category) = 'grooming' AND lower(name) IN (
    'standard full styling & haircut package',
    'full dematting & coat restore therapy'
))
OR (lower(category) = 'bathing & drying' AND lower(name) = 'organic fresh bath & high-velocity blowdry')
OR (lower(category) = 'premium & medicated bathing' AND lower(name) = 'antiseptic & fungal relief medicated bath')
OR (lower(category) = 'spa' AND lower(name) = 'aromatherapy paw & coat spa treatment')
OR (lower(category) = 'hygiene' AND lower(name) = 'anal gland expression & cleaning');

-- 3. Upsert / seed complete granular service catalog (idempotent)
WITH desired_services (category, name, description, price, duration_minutes) AS (
    VALUES
    -- Diagnostics (7)
    ('Diagnostics', 'CBC', 'Complete Blood Count (CBC) diagnostic blood panel.', 350.00, 20),
    ('Diagnostics', 'LFT', 'Liver Function Test (LFT) diagnostic blood panel.', 500.00, 20),
    ('Diagnostics', 'KFT', 'Kidney Function Test (KFT) diagnostic blood panel.', 500.00, 20),
    ('Diagnostics', 'LP', 'Lipid Profile (LP) diagnostic blood panel.', 500.00, 20),
    ('Diagnostics', 'TOTAL PROFILE', 'Comprehensive Total Diagnostic Blood Profile.', 1500.00, 30),
    ('Diagnostics', 'ULTRA SONOGRAPHY', 'Veterinary Ultrasound / Ultrasonography imaging scan.', 1200.00, 30),
    ('Diagnostics', 'X-RAY', 'Digital veterinary X-Ray radiographic imaging.', 800.00, 25),

    -- Deworming (4: Dog Puppy/Adult, Cat Kitten/Adult)
    ('Deworming', 'Dog Deworming - Puppy Deworming', 'Routine puppy internal parasite control dose customized to weight.', 149.00, 15),
    ('Deworming', 'Dog Deworming - Adult Dog Deworming', 'Broad-spectrum deworming treatment for adult dogs.', 199.00, 15),
    ('Deworming', 'Cat Deworming - Kitten Deworming', 'Gentle kitten internal parasite control dose.', 149.00, 15),
    ('Deworming', 'Cat Deworming - Adult Cat Deworming', 'Broad-spectrum deworming treatment for adult cats.', 199.00, 15),

    -- Vaccination (6: Dog + Cat)
    ('Vaccination', 'Dog Vaccination - Anti-Rabies (ARV)', 'Mandatory Anti-Rabies immunization for dogs.', 499.00, 15),
    ('Vaccination', 'Dog Vaccination - 7-in-1 (Dog Essential)', 'Core 7-in-1 DHPPiL essential dog vaccine.', 1299.00, 20),
    ('Vaccination', 'Dog Vaccination - 9-in-1 (Advanced Dog)', 'Advanced 9-in-1 comprehensive dog vaccine.', 1499.00, 20),
    ('Vaccination', 'Dog Vaccination - DHPPI+RL(Combined Vaccine)', 'Combined DHPPi+RL core vaccination for dogs.', 1499.00, 20),
    ('Vaccination', 'Dog Vaccination - Kennel Cough Vaccine', 'Bordetella / Kennel Cough protection for dogs.', 899.00, 15),
    ('Vaccination', 'Cat Vaccination - Anti-Rabies (ARV)', 'Mandatory Anti-Rabies immunization for cats.', 499.00, 15),
    ('Vaccination', 'Cat Vaccination - Tricat / FVRCP (Cat)', 'Core Tricat / FVRCP immunization for cats.', 1199.00, 20),

    -- Grooming (18: Small, Medium, Large x 6 packages)
    ('Grooming', 'Small Breed - Zero cut + bathing', 'Full zero trim haircut with warm bath & blowdry for small breeds.', 2000.00, 75),
    ('Grooming', 'Small Breed - Only haircut', 'Breed-standard scissor & clipper haircut for small breeds.', 1500.00, 60),
    ('Grooming', 'Small Breed - Premium cut & Bathing', 'Premium styling cut with botanical bath & conditioning for small breeds.', 2500.00, 90),
    ('Grooming', 'Small Breed - Puppy haircut (4MM) + Bathing', 'Gentle 4MM puppy trim with bath for small breeds.', 1500.00, 60),
    ('Grooming', 'Small Breed - Summer haircut + Bathing', 'Cooling summer trim with bath & blowdry for small breeds.', 2000.00, 75),
    ('Grooming', 'Small Breed - Teddy Bear haircut + Bathing', 'Signature Teddy Bear styling cut with bath for small breeds.', 2500.00, 90),

    ('Grooming', 'Medium Breed - Zero cut + bathing', 'Full zero trim haircut with warm bath & blowdry for medium breeds.', 2200.00, 80),
    ('Grooming', 'Medium Breed - Only haircut', 'Breed-standard scissor & clipper haircut for medium breeds.', 1700.00, 65),
    ('Grooming', 'Medium Breed - Premium cut & Bathing', 'Premium styling cut with botanical bath & conditioning for medium breeds.', 2700.00, 95),
    ('Grooming', 'Medium Breed - Puppy haircut (4MM) + Bathing', 'Gentle 4MM puppy trim with bath for medium breeds.', 1700.00, 65),
    ('Grooming', 'Medium Breed - Summer haircut + Bathing', 'Cooling summer trim with bath & blowdry for medium breeds.', 2200.00, 80),
    ('Grooming', 'Medium Breed - Teddy Bear haircut + Bathing', 'Signature Teddy Bear styling cut with bath for medium breeds.', 2700.00, 95),

    ('Grooming', 'Large Breed - Zero cut + bathing', 'Full zero trim haircut with warm bath & blowdry for large breeds.', 2300.00, 90),
    ('Grooming', 'Large Breed - Only haircut', 'Breed-standard scissor & clipper haircut for large breeds.', 1800.00, 75),
    ('Grooming', 'Large Breed - Premium cut & Bathing', 'Premium styling cut with botanical bath & conditioning for large breeds.', 2800.00, 105),
    ('Grooming', 'Large Breed - Puppy haircut (4MM) + Bathing', 'Gentle 4MM puppy trim with bath for large breeds.', 1800.00, 75),
    ('Grooming', 'Large Breed - Summer haircut + Bathing', 'Cooling summer trim with bath & blowdry for large breeds.', 2300.00, 90),
    ('Grooming', 'Large Breed - Teddy Bear haircut + Bathing', 'Signature Teddy Bear styling cut with bath for large breeds.', 2800.00, 105),

    -- Bathing & Drying (4)
    ('Bathing & Drying', 'Small (>10 kg)', 'Refreshing bath and high-velocity blowdry for small pets.', 499.00, 35),
    ('Bathing & Drying', 'Medium (10-20 kg)', 'Refreshing bath and high-velocity blowdry for medium pets.', 599.00, 45),
    ('Bathing & Drying', 'Large (20-40 kg)', 'Refreshing bath and high-velocity blowdry for large pets.', 699.00, 55),
    ('Bathing & Drying', 'Xtra Large (>40 kg)', 'Refreshing bath and high-velocity blowdry for extra-large pets.', 799.00, 65),

    -- Premium & Medicated Bathing (8)
    ('Premium & Medicated Bathing', 'Premium Bathing - Small', 'Premium conditioning bath & coat care for small pets.', 699.00, 45),
    ('Premium & Medicated Bathing', 'Premium Bathing - Medium', 'Premium conditioning bath & coat care for medium pets.', 799.00, 50),
    ('Premium & Medicated Bathing', 'Premium Bathing - Large', 'Premium conditioning bath & coat care for large pets.', 899.00, 60),
    ('Premium & Medicated Bathing', 'Premium Bathing - Extra Large', 'Premium conditioning bath & coat care for extra-large pets.', 999.00, 70),
    ('Premium & Medicated Bathing', 'Medicated Bathing - Small', 'Antiseptic & fungal relief medicated bath for small pets.', 699.00, 45),
    ('Premium & Medicated Bathing', 'Medicated Bathing - Medium', 'Antiseptic & fungal relief medicated bath for medium pets.', 799.00, 50),
    ('Premium & Medicated Bathing', 'Medicated Bathing - Large', 'Antiseptic & fungal relief medicated bath for large pets.', 899.00, 60),
    ('Premium & Medicated Bathing', 'Medicated Bathing - Extra Large', 'Antiseptic & fungal relief medicated bath for extra-large pets.', 999.00, 70),

    -- Spa Add-ons (5)
    ('Spa', 'Nail cutting & Filling', 'Safe nail clipping and smooth filing.', 300.00, 20),
    ('Spa', 'Ear Cleaning', 'Gentle veterinary ear canal cleaning.', 200.00, 15),
    ('Spa', 'Sanitary Cuts', 'Hygienic sanitary area trimming.', 300.00, 20),
    ('Spa', 'Sanitary cut & Face cut', 'Hygienic sanitary trim combined with neat face trim.', 500.00, 30),
    ('Spa', 'Anal Gland Expression (Standard)', 'Safe professional anal gland expression by veterinary nurse.', 300.00, 15),

    -- Boarding (3)
    ('Boarding', 'Dog Boarding - Small Breed (Per Day)', 'Supervised per-day boarding stay for small breed dogs.', 599.00, 60),
    ('Boarding', 'Dog Boarding - Large Breed (Per Day)', 'Supervised per-day boarding stay for large breed dogs.', 799.00, 60),
    ('Boarding', 'Cat Boarding (Per Day)', 'Quiet, climate-controlled per-day boarding stay for cats.', 499.00, 60),

    -- Vet at Home (1)
    ('Vet at Home', 'Vet at Home Visit', 'Home visit veterinary checkup and doorstep medical care.', 399.00, 45)
)
INSERT INTO public.services (category, name, description, price, base_price, duration_minutes, is_active)
SELECT d.category, d.name, d.description, d.price, d.price, d.duration_minutes, true
FROM desired_services d
WHERE NOT EXISTS (
    SELECT 1
    FROM public.services s
    WHERE lower(s.category) = lower(d.category)
      AND lower(s.name) = lower(d.name)
);
