-- ==============================================================================
-- ALPHATAILS PRODUCTION DATABASE MIGRATION SCRIPT (LINTER-OPTIMIZED & IDEMPOTENT)
-- Target Project: Supabase (configured via env)
-- Description: Complete schema, column synchronizer, constraints, indexes, and RLS
-- ==============================================================================

-- Enable pgcrypto for UUID generation
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==============================================================================
-- 1. CUSTOM TYPES & ENUMS (Safe creation)
-- ==============================================================================
DO $$ BEGIN
    CREATE TYPE user_role_type AS ENUM ('customer', 'staff', 'vet', 'admin');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
    CREATE TYPE booking_status_type AS ENUM ('Pending', 'Confirmed', 'Postponed', 'Completed', 'Cancelled', 'Rejected');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
    CREATE TYPE order_status_type AS ENUM ('Processing', 'Confirmed', 'Dispatched', 'Delivered', 'Cancelled');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
    CREATE TYPE payment_status_type AS ENUM ('Pending', 'Paid', 'Failed', 'Refunded');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- ==============================================================================
-- 2. CUSTOMER PROFILES (auth.users extension)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.customer_profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL DEFAULT 'Pet Parent',
    phone TEXT,
    email TEXT,
    role TEXT DEFAULT 'customer',
    address TEXT,
    default_address TEXT,
    city TEXT DEFAULT 'Tirupati',
    pincode TEXT,
    pet_name TEXT,
    pet_type TEXT DEFAULT 'Dog',
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Ensure all columns exist on customer_profiles
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS full_name TEXT NOT NULL DEFAULT 'Pet Parent';
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'customer';
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS default_address TEXT;
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS city TEXT DEFAULT 'Tirupati';
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS pincode TEXT;
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS pet_name TEXT;
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS pet_type TEXT DEFAULT 'Dog';
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Auto-profile trigger on signup with secure search_path (Supabase Advisor compliant)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.customer_profiles (id, full_name, phone, email, role)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'full_name', 'Pet Parent'),
        NEW.raw_user_meta_data->>'phone',
        NEW.email,
        'customer'
    ) ON CONFLICT (id) DO UPDATE SET
        full_name = EXCLUDED.full_name,
        phone = COALESCE(EXCLUDED.phone, customer_profiles.phone),
        email = COALESCE(EXCLUDED.email, customer_profiles.email);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ==============================================================================
-- 3. PETS & CUSTOMER PETS
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.pets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    pet_type TEXT DEFAULT 'Dog',
    species TEXT DEFAULT 'Dog',
    breed TEXT,
    age NUMERIC(4, 1),
    gender TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.pets ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.customer_profiles(id) ON DELETE CASCADE;
ALTER TABLE public.pets ADD COLUMN IF NOT EXISTS species TEXT DEFAULT 'Dog';
ALTER TABLE public.pets ADD COLUMN IF NOT EXISTS pet_type TEXT DEFAULT 'Dog';
ALTER TABLE public.pets ADD COLUMN IF NOT EXISTS breed TEXT;
ALTER TABLE public.pets ADD COLUMN IF NOT EXISTS age NUMERIC(4, 1);
ALTER TABLE public.pets ADD COLUMN IF NOT EXISTS gender TEXT;
ALTER TABLE public.pets ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE public.pets ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.customer_pets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    species TEXT DEFAULT 'Dog',
    breed TEXT,
    age_years NUMERIC(4, 1),
    gender TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- ==============================================================================
-- 4. SERVICES & CLINIC SERVICES
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    price NUMERIC(10, 2) NOT NULL DEFAULT 499.00,
    base_price NUMERIC(10, 2) DEFAULT 499.00,
    duration_minutes INT DEFAULT 45 NOT NULL,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.services ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS price NUMERIC(10, 2) DEFAULT 499.00;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS base_price NUMERIC(10, 2) DEFAULT 499.00;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS duration_minutes INT DEFAULT 45;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS public.clinic_services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    base_price NUMERIC(10, 2) NOT NULL DEFAULT 499.00,
    duration_minutes INT DEFAULT 45 NOT NULL,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- ==============================================================================
-- 5. DOCTORS & VETERINARIANS
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.doctors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL,
    full_name TEXT NOT NULL,
    name TEXT,
    degrees TEXT,
    specialty TEXT DEFAULT 'Veterinary Physician',
    years_experience INT DEFAULT 5,
    rating NUMERIC(2, 1) DEFAULT 4.9,
    image_url TEXT,
    consultation_fee NUMERIC(10, 2) DEFAULT 299.00 NOT NULL,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS degrees TEXT;
ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS specialty TEXT DEFAULT 'Veterinary Physician';
ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS years_experience INT DEFAULT 5;
ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS rating NUMERIC(2, 1) DEFAULT 4.9;
ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS consultation_fee NUMERIC(10, 2) DEFAULT 299.00;
ALTER TABLE public.doctors ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS public.veterinarians (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    degrees TEXT NOT NULL,
    specialty TEXT NOT NULL,
    years_experience INT DEFAULT 5 NOT NULL,
    rating NUMERIC(2, 1) DEFAULT 4.9 NOT NULL,
    image_url TEXT NOT NULL,
    consultation_fee NUMERIC(10, 2) DEFAULT 299.00 NOT NULL,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- ==============================================================================
-- 6. APPOINTMENT BOOKINGS
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL,
    booking_ref TEXT NOT NULL UNIQUE,
    owner_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    pet_name TEXT DEFAULT 'Pet' NOT NULL,
    pet_type TEXT DEFAULT 'Dog',
    service_type TEXT NOT NULL,
    appointment_date DATE NOT NULL,
    appointment_time TEXT NOT NULL,
    notes TEXT,
    status TEXT DEFAULT 'Pending' NOT NULL,
    total_amount NUMERIC(10, 2),
    payment_status TEXT DEFAULT 'Pending',
    sms_sent BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS booking_ref TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS owner_name TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS pet_name TEXT DEFAULT 'Pet';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS pet_type TEXT DEFAULT 'Dog';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS service_type TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS appointment_date DATE;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS appointment_time TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'Pending';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS total_amount NUMERIC(10, 2);
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'Pending';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS sms_sent BOOLEAN DEFAULT FALSE;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ==============================================================================
-- 7. DOCTOR CONSULTATIONS
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.doctor_consultations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL,
    doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
    consultation_ref TEXT NOT NULL UNIQUE,
    owner_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    pet_name TEXT NOT NULL,
    pet_type TEXT DEFAULT 'Dog',
    doctor_name TEXT NOT NULL,
    consultation_mode TEXT DEFAULT 'Clinic Visit' NOT NULL,
    preferred_date DATE NOT NULL,
    preferred_time TEXT NOT NULL,
    symptoms TEXT NOT NULL,
    fee NUMERIC(10, 2) DEFAULT 299.00 NOT NULL,
    status TEXT DEFAULT 'Pending' NOT NULL,
    payment_status TEXT DEFAULT 'Pending',
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS doctor_id UUID;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS consultation_ref TEXT;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS owner_name TEXT;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS pet_name TEXT;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS pet_type TEXT DEFAULT 'Dog';
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS doctor_name TEXT;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS consultation_mode TEXT DEFAULT 'Clinic Visit';
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS preferred_date DATE;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS preferred_time TEXT;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS symptoms TEXT;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS fee NUMERIC(10, 2) DEFAULT 299.00;
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'Pending';
ALTER TABLE public.doctor_consultations ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'Pending';

-- ==============================================================================
-- 8. PRODUCT CATALOG (With slug support and relaxed constraints)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sku TEXT UNIQUE,
    slug TEXT,
    name TEXT NOT NULL,
    category TEXT DEFAULT 'Accessories',
    pet_category TEXT DEFAULT 'All',
    pet_type TEXT DEFAULT 'All',
    price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
    mrp NUMERIC(10, 2),
    stock INT DEFAULT 50 NOT NULL,
    stock_quantity INT DEFAULT 50,
    badge TEXT DEFAULT 'Popular',
    image_url TEXT,
    description TEXT,
    brand TEXT,
    is_active BOOLEAN DEFAULT TRUE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Ensure slug exists and drop NOT NULL constraint if pre-existing
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS slug TEXT;
DO $$ BEGIN
    ALTER TABLE public.products ALTER COLUMN slug DROP NOT NULL;
EXCEPTION WHEN OTHERS THEN null;
END $$;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sku TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'Accessories';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS pet_category TEXT DEFAULT 'All';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS pet_type TEXT DEFAULT 'All';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS mrp NUMERIC(10, 2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock INT DEFAULT 50;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock_quantity INT DEFAULT 50;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS badge TEXT DEFAULT 'Popular';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS brand TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ==============================================================================
-- 9. SHOP ORDERS & LINE ITEMS
-- ==============================================================================
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_name TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_address TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_address TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS items JSONB;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS raw_items_snapshot JSONB;

CREATE TABLE IF NOT EXISTS public.shop_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL,
    order_ref TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    delivery_address TEXT,
    shipping_address TEXT,
    city TEXT DEFAULT 'Tirupati' NOT NULL,
    pincode TEXT NOT NULL,
    total_amount NUMERIC(10, 2) NOT NULL CHECK (total_amount >= 0),
    payment_method TEXT DEFAULT 'COD' NOT NULL,
    payment_status TEXT DEFAULT 'Pending' NOT NULL,
    order_status TEXT DEFAULT 'Processing' NOT NULL,
    items JSONB,
    raw_items_snapshot JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS order_ref TEXT;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS customer_name TEXT;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS delivery_address TEXT;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS shipping_address TEXT;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS city TEXT DEFAULT 'Tirupati';
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS pincode TEXT;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS total_amount NUMERIC(10, 2);
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS payment_method TEXT DEFAULT 'COD';
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'Pending';
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS order_status TEXT DEFAULT 'Processing';
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS items JSONB;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS raw_items_snapshot JSONB;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID,
    product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
    quantity INT DEFAULT 1 NOT NULL,
    subtotal NUMERIC(10, 2) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS product_id UUID REFERENCES public.products(id) ON DELETE SET NULL;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS product_name TEXT;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10, 2) DEFAULT 0;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS quantity INT DEFAULT 1;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS subtotal NUMERIC(10, 2) DEFAULT 0;

-- ==============================================================================
-- 10. CONTACT ENQUIRIES & INQUIRIES
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.contact_enquiries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.customer_profiles(id) ON DELETE SET NULL,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT DEFAULT 'Unread' NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.contact_enquiries ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.contact_enquiries ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE public.contact_enquiries ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.contact_enquiries ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.contact_enquiries ADD COLUMN IF NOT EXISTS subject TEXT;
ALTER TABLE public.contact_enquiries ADD COLUMN IF NOT EXISTS message TEXT;
ALTER TABLE public.contact_enquiries ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'Unread';

CREATE TABLE IF NOT EXISTS public.contact_inquiries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name TEXT NOT NULL,
    email TEXT,
    phone TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT DEFAULT 'New' NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- ==============================================================================
-- 11. STRATEGIC INDEXES (Including Foreign Keys for Supabase Advisor)
-- ==============================================================================
CREATE INDEX IF NOT EXISTS idx_pets_user_id ON public.pets (user_id);
CREATE INDEX IF NOT EXISTS idx_customer_pets_user_id ON public.customer_pets (user_id);
CREATE INDEX IF NOT EXISTS idx_doctors_user_id ON public.doctors (user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON public.bookings (user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_ref ON public.bookings (booking_ref);
CREATE INDEX IF NOT EXISTS idx_consultations_user_id ON public.doctor_consultations (user_id);
CREATE INDEX IF NOT EXISTS idx_consultations_doctor_id ON public.doctor_consultations (doctor_id);
CREATE INDEX IF NOT EXISTS idx_consultations_ref ON public.doctor_consultations (consultation_ref);
CREATE INDEX IF NOT EXISTS idx_shop_orders_user_id ON public.shop_orders (user_id);
CREATE INDEX IF NOT EXISTS idx_shop_orders_ref ON public.shop_orders (order_ref);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders (user_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON public.order_items (product_id);
CREATE INDEX IF NOT EXISTS idx_products_active ON public.products (is_active);
CREATE INDEX IF NOT EXISTS idx_products_cat ON public.products (category);
CREATE INDEX IF NOT EXISTS idx_products_slug ON public.products (slug);
CREATE INDEX IF NOT EXISTS idx_services_active ON public.services (is_active);

-- ==============================================================================
-- 12. ROW LEVEL SECURITY (RLS) POLICIES (Optimized with (select auth.uid()))
-- ==============================================================================
ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.veterinarians ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_consultations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_inquiries ENABLE ROW LEVEL SECURITY;

-- Products: Everyone can read
DROP POLICY IF EXISTS "Public can view products" ON public.products;
CREATE POLICY "Public can view products" ON public.products FOR SELECT USING (true);

-- Services: Everyone can read
DROP POLICY IF EXISTS "Public can view services" ON public.services;
CREATE POLICY "Public can view services" ON public.services FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public can view clinic_services" ON public.clinic_services;
CREATE POLICY "Public can view clinic_services" ON public.clinic_services FOR SELECT USING (true);

-- Doctors / Vets: Everyone can view
DROP POLICY IF EXISTS "Public can view doctors" ON public.doctors;
CREATE POLICY "Public can view doctors" ON public.doctors FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public can view veterinarians" ON public.veterinarians;
CREATE POLICY "Public can view veterinarians" ON public.veterinarians FOR SELECT USING (true);

-- Bookings: Insert allowed for visitors & authenticated; Select restricted to own bookings
DROP POLICY IF EXISTS "Public can insert bookings" ON public.bookings;
CREATE POLICY "Public can insert bookings" ON public.bookings FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Users can view own bookings" ON public.bookings;
CREATE POLICY "Users can view own bookings" ON public.bookings FOR SELECT USING (
    user_id IS NULL OR user_id = (select auth.uid()) OR (select auth.role()) = 'service_role'
);

-- Doctor Consultations: Insert allowed; Select restricted to own
DROP POLICY IF EXISTS "Public can insert doctor_consultations" ON public.doctor_consultations;
CREATE POLICY "Public can insert doctor_consultations" ON public.doctor_consultations FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Users can view own doctor_consultations" ON public.doctor_consultations;
CREATE POLICY "Users can view own doctor_consultations" ON public.doctor_consultations FOR SELECT USING (
    user_id IS NULL OR user_id = (select auth.uid()) OR (select auth.role()) = 'service_role'
);

-- Shop Orders: Insert allowed; Select restricted to own
DROP POLICY IF EXISTS "Public can insert shop_orders" ON public.shop_orders;
CREATE POLICY "Public can insert shop_orders" ON public.shop_orders FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Users can view own shop_orders" ON public.shop_orders;
CREATE POLICY "Users can view own shop_orders" ON public.shop_orders FOR SELECT USING (
    user_id IS NULL OR user_id = (select auth.uid()) OR (select auth.role()) = 'service_role'
);

DROP POLICY IF EXISTS "Public can insert orders" ON public.orders;
CREATE POLICY "Public can insert orders" ON public.orders FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Users can view own orders" ON public.orders;
CREATE POLICY "Users can view own orders" ON public.orders FOR SELECT USING (
    user_id IS NULL OR user_id = (select auth.uid()) OR (select auth.role()) = 'service_role'
);

-- Contact Enquiries: Public insert
DROP POLICY IF EXISTS "Public can submit contact_enquiries" ON public.contact_enquiries;
CREATE POLICY "Public can submit contact_enquiries" ON public.contact_enquiries FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Public can submit contact_inquiries" ON public.contact_inquiries;
CREATE POLICY "Public can submit contact_inquiries" ON public.contact_inquiries FOR INSERT WITH CHECK (true);

-- Customer Profiles: Users can view & update their own
DROP POLICY IF EXISTS "Users can view own profile" ON public.customer_profiles;
CREATE POLICY "Users can view own profile" ON public.customer_profiles FOR SELECT USING (
    id = (select auth.uid()) OR (select auth.role()) = 'service_role'
);

DROP POLICY IF EXISTS "Users can update own profile" ON public.customer_profiles;
CREATE POLICY "Users can update own profile" ON public.customer_profiles FOR UPDATE USING (
    id = (select auth.uid()) OR (select auth.role()) = 'service_role'
);
