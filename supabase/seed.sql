-- ==============================================================================
-- ALPHATAILS COMPLETE PRODUCTION SEED SCRIPT
-- Target Project: Supabase (configured via env)
-- ==============================================================================

-- ==============================================================================
-- 1. SEED PRODUCTS CATALOG (8 Verified Items with Slugs)
-- ==============================================================================
INSERT INTO public.products (
    sku,
    slug,
    name,
    category,
    pet_category,
    pet_type,
    brand,
    price,
    mrp,
    stock,
    stock_quantity,
    badge,
    image_url,
    description,
    is_active
)
VALUES
(
    'DOG-FOOD-01',
    'royal-canin-maxi-adult-dry-dog-food-4kg',
    'Royal Canin Maxi Adult Dry Dog Food (4 kg)',
    'dogfood',
    'dog',
    'dog',
    'Royal Canin',
    2890.00,
    3400.00,
    25,
    25,
    '15% OFF',
    'https://images.unsplash.com/photo-1589924691995-400dc9ecc119?auto=format&fit=crop&w=600&q=80',
    'Complete nutritional dry dog food for large adult breeds with high digestibility.',
    true
),
(
    'MED-TICK-01',
    'bravecto-chewable-tick-flea-tablet-dogs',
    'Bravecto Chewable Tick & Flea Tablet for Dogs',
    'deworming',
    'dog',
    'dog',
    'MSD Animal Health',
    1620.00,
    1800.00,
    40,
    40,
    '10% OFF',
    'https://images.unsplash.com/photo-1601758228041-f3b2795255f1?auto=format&fit=crop&w=600&q=80',
    'Oral chew providing 12 weeks of unbroken protection against ticks and fleas.',
    true
),
(
    'DOG-FOOD-02',
    'pedigree-pro-expert-nutrition-chicken-rice-3kg',
    'Pedigree Pro Expert Nutrition Chicken & Rice (3 kg)',
    'dogfood',
    'dog',
    'dog',
    'Pedigree Pro',
    1105.00,
    1300.00,
    30,
    30,
    '15% OFF',
    'https://images.unsplash.com/photo-1568640347023-a616a30bc3bd?auto=format&fit=crop&w=600&q=80',
    'Professional nutrition formulated for active working and energetic family dogs.',
    true
),
(
    'MED-DEWORM-01',
    'drontal-plus-tasty-bone-deworming-tablets-pack-of-4',
    'Drontal Plus Tasty Bone Deworming Tablets (Pack of 4)',
    'deworming',
    'dog',
    'dog',
    'Bayer / Elanco',
    495.00,
    550.00,
    50,
    50,
    '10% OFF',
    'https://images.unsplash.com/photo-1583337130417-3346a1be7dee?auto=format&fit=crop&w=600&q=80',
    'Tasty bone-shaped broad-spectrum dewormer for complete gastrointestinal worm eradication.',
    true
),
(
    'ACC-HARNESS-01',
    'tactical-padded-no-pull-dog-harness-all-sizes',
    'Tactical Padded No-Pull Dog Harness (All Sizes)',
    'Accessories',
    'dog',
    'dog',
    'AlphaTails Tactical',
    1299.00,
    1699.00,
    35,
    35,
    'Bestseller',
    'https://images.unsplash.com/photo-1576201836106-db1758fd1c97?auto=format&fit=crop&w=600&q=80',
    'Heavy-duty nylon harness with breathable padding and dual leash attachment clips.',
    true
),
(
    'GROOM-SHAMPOO-01',
    'herbal-neem-aloe-vera-anti-tick-dog-shampoo-250ml',
    'Herbal Neem & Aloe Vera Anti-Tick Dog Shampoo (250ml)',
    'Grooming',
    'All',
    'All',
    'AlphaTails Care',
    349.00,
    450.00,
    60,
    60,
    'Natural',
    'https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?auto=format&fit=crop&w=600&q=80',
    'Organic botanical formula that eliminates ticks, softens fur, and soothes dry skin.',
    true
),
(
    'TOY-CHEW-01',
    'ultra-durable-rubber-dental-bone-chew-toy',
    'Ultra-Durable Rubber Dental Bone Chew Toy',
    'Toys',
    'dog',
    'dog',
    'AlphaTails Play',
    249.00,
    399.00,
    80,
    80,
    'Top Rated',
    'https://images.unsplash.com/photo-1535294435445-d7249524ef2e?auto=format&fit=crop&w=600&q=80',
    'BPA-free natural rubber chew toy designed to massage gums and clean teeth.',
    true
),
(
    'BED-ORTHO-01',
    'orthopedic-memory-foam-pet-bed-waterproof-liner',
    'Orthopedic Memory Foam Pet Bed (Waterproof Liner)',
    'Bedding',
    'All',
    'All',
    'AlphaTails Sleep',
    1899.00,
    2499.00,
    15,
    15,
    'Premium',
    'https://images.unsplash.com/photo-1541599540903-216a46ca1dc0?auto=format&fit=crop&w=600&q=80',
    'High-density therapeutic memory foam bed supporting joints and senior pets.',
    true
)
ON CONFLICT (sku) DO UPDATE SET
    slug = EXCLUDED.slug,
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    pet_category = EXCLUDED.pet_category,
    pet_type = EXCLUDED.pet_type,
    brand = EXCLUDED.brand,
    price = EXCLUDED.price,
    mrp = EXCLUDED.mrp,
    stock = EXCLUDED.stock,
    stock_quantity = EXCLUDED.stock_quantity,
    badge = EXCLUDED.badge,
    image_url = EXCLUDED.image_url,
    description = EXCLUDED.description,
    is_active = EXCLUDED.is_active;

-- ==============================================================================
-- 2. SEED DOCTORS & VETERINARIANS
-- ==============================================================================
INSERT INTO public.doctors (full_name, name, degrees, specialty, years_experience, rating, image_url, consultation_fee, is_active)
VALUES
(
    'Dr. Anudeep',
    'Dr. Anudeep',
    'BVSc & AH, WVS',
    'General Physician and Surgeon',
    8,
    4.9,
    'https://res.cloudinary.com/koa1q8pv/image/upload/v1792399788/WhatsApp_Image_2026-10-19_at_7.47.33_AM_2.jpg',
    299.00,
    true
),
(
    'Dr. Sneha Reddy',
    'Dr. Sneha Reddy',
    'MVSc',
    'Veterinary Dermatologist & Allergist',
    6,
    4.9,
    'https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=600&q=80',
    499.00,
    true
),
(
    'Dr. Vikram Rao',
    'Dr. Vikram Rao',
    'BVSc & AH',
    'Senior Orthopedic Surgeon',
    10,
    4.8,
    'https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=600&q=80',
    799.00,
    true
),
(
    'Dr. Priyanka Sharma',
    'Dr. Priyanka Sharma',
    'MVSc',
    'Internal Medicine & Feline Care',
    7,
    4.9,
    'https://images.unsplash.com/photo-1594824813506-69278917e8ff?auto=format&fit=crop&w=600&q=80',
    399.00,
    true
)
ON CONFLICT DO NOTHING;

INSERT INTO public.veterinarians (name, degrees, specialty, years_experience, rating, image_url, consultation_fee, is_active)
VALUES
(
    'Dr. Anudeep',
    'BVSc & AH, WVS',
    'General Physician and Surgeon',
    8,
    4.9,
    'https://res.cloudinary.com/koa1q8pv/image/upload/v1792399788/WhatsApp_Image_2026-10-19_at_7.47.33_AM_2.jpg',
    299.00,
    true
),
(
    'Dr. Sneha Reddy',
    'MVSc',
    'Veterinary Dermatologist & Allergist',
    6,
    4.9,
    'https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=600&q=80',
    499.00,
    true
),
(
    'Dr. Vikram Rao',
    'BVSc & AH',
    'Senior Orthopedic Surgeon',
    10,
    4.8,
    'https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=600&q=80',
    799.00,
    true
),
(
    'Dr. Priyanka Sharma',
    'MVSc',
    'Internal Medicine & Feline Care',
    7,
    4.9,
    'https://images.unsplash.com/photo-1594824813506-69278917e8ff?auto=format&fit=crop&w=600&q=80',
    399.00,
    true
)
ON CONFLICT DO NOTHING;

-- ==============================================================================
-- 3. SEED SERVICES & CLINIC SERVICES
-- ==============================================================================
INSERT INTO public.services (category, name, description, price, base_price, duration_minutes, is_active)
VALUES
('Deworming', 'Puppy / Kitten Single Deworming Dose', 'Routine internal parasite control dose customized to pet weight.', 149.00, 149.00, 15, true),
('Deworming', 'Adult Dog / Cat Broad-Spectrum Deworming', 'Comprehensive tapeworm, hookworm, and roundworm treatment.', 299.00, 299.00, 15, true),
('Tick Treatment', 'Spot-On Anti-Tick & Flea Treatment', 'Fast-acting topical formulation providing 30-day continuous protection.', 350.00, 350.00, 20, true),
('Tick Treatment', 'Full Body Medicated Anti-Tick Dip Bath', 'Complete eradication bath for severe infestation with gentle coat wash.', 799.00, 799.00, 45, true),
('Vaccination', '7-in-1 / 9-in-1 Annual Booster Vaccine', 'Core DHPPiL vaccine with health certification and digital card.', 799.00, 799.00, 20, true),
('Vaccination', 'Anti-Rabies Primary / Booster Dose', 'Mandatory safe immunization with official municipal booklet registration.', 499.00, 499.00, 15, true),
('Grooming', 'Standard Full Styling & Haircut Package', 'Breed-standard scissor styling, ear cleaning, and sanitary trimming.', 1500.00, 1500.00, 60, true),
('Grooming', 'Full Dematting & Coat Restore Therapy', 'Painless knot detangling, skin soothing serum, and paw balm therapy.', 2200.00, 2200.00, 90, true),
('Bathing & Drying', 'Organic Fresh Bath & High-Velocity Blowdry', 'Hypoallergenic botanical shampoo, warm water bath, and fluff dry.', 499.00, 499.00, 40, true),
('Premium & Medicated Bathing', 'Antiseptic & Fungal Relief Medicated Bath', 'Veterinary prescription medicated bath targeting skin dermatitis.', 699.00, 699.00, 50, true),
('Spa', 'Aromatherapy Paw & Coat Spa Treatment', 'Relaxing essential oil massage, coat shine conditioner, and nail trim.', 499.00, 499.00, 30, true),
('Hygiene', 'Anal Gland Expression & Cleaning', 'Safe professional expression by veterinary nurse avoiding impaction.', 300.00, 300.00, 15, true)
ON CONFLICT DO NOTHING;

INSERT INTO public.clinic_services (category, name, description, base_price, duration_minutes, is_active)
VALUES
('Deworming', 'Puppy / Kitten Single Deworming Dose', 'Routine internal parasite control dose customized to pet weight.', 149.00, 15, true),
('Deworming', 'Adult Dog / Cat Broad-Spectrum Deworming', 'Comprehensive tapeworm, hookworm, and roundworm treatment.', 299.00, 15, true),
('Tick Treatment', 'Spot-On Anti-Tick & Flea Treatment', 'Fast-acting topical formulation providing 30-day continuous protection.', 350.00, 20, true),
('Tick Treatment', 'Full Body Medicated Anti-Tick Dip Bath', 'Complete eradication bath for severe infestation with gentle coat wash.', 799.00, 45, true),
('Vaccination', '7-in-1 / 9-in-1 Annual Booster Vaccine', 'Core DHPPiL vaccine with health certification and digital card.', 799.00, 20, true),
('Vaccination', 'Anti-Rabies Primary / Booster Dose', 'Mandatory safe immunization with official municipal booklet registration.', 499.00, 15, true),
('Grooming', 'Standard Full Styling & Haircut Package', 'Breed-standard scissor styling, ear cleaning, and sanitary trimming.', 1500.00, 60, true),
('Grooming', 'Full Dematting & Coat Restore Therapy', 'Painless knot detangling, skin soothing serum, and paw balm therapy.', 2200.00, 90, true),
('Bathing & Drying', 'Organic Fresh Bath & High-Velocity Blowdry', 'Hypoallergenic botanical shampoo, warm water bath, and fluff dry.', 499.00, 40, true),
('Premium & Medicated Bathing', 'Antiseptic & Fungal Relief Medicated Bath', 'Veterinary prescription medicated bath targeting skin dermatitis.', 699.00, 50, true),
('Spa', 'Aromatherapy Paw & Coat Spa Treatment', 'Relaxing essential oil massage, coat shine conditioner, and nail trim.', 499.00, 30, true),
('Hygiene', 'Anal Gland Expression & Cleaning', 'Safe professional expression by veterinary nurse avoiding impaction.', 300.00, 15, true)
ON CONFLICT DO NOTHING;
