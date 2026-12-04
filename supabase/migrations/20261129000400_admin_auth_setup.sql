-- ==============================================================================
-- ALPHATAILS: ADMIN USER PROVISIONING & SECURITY SETUP
-- Target Project: Supabase (configured via env)
-- Execute in Supabase SQL Editor (https://supabase.com/dashboard/project/hknuzqtfqpfulsgaqnhh/sql)
--
-- This script ensures that ONLY users configured by you in SQL can access
-- the Admin Portal. Public customer signups are permanently restricted to 'customer'.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- METHOD 1: PROMOTE AN EXISTING REGISTERED EMAIL TO ADMIN
-- Use this if you have already signed up with your email on login.html:
-- Replace 'admin@alphatails.in' with your actual admin email address.
-- ------------------------------------------------------------------------------

/*
-- Step 1: Set database profile role to 'admin'
UPDATE public.customer_profiles
SET role = 'admin'
WHERE email = 'admin@alphatails.in';

-- Step 2: Set auth token JWT metadata role to 'admin'
UPDATE auth.users
SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb,
    raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb
WHERE email = 'admin@alphatails.in';
*/

-- ------------------------------------------------------------------------------
-- METHOD 2: CREATE A BRAND NEW ADMIN USER DIRECTLY IN SQL
-- Provide your desired Admin Email and Password below, then click "RUN".
-- ------------------------------------------------------------------------------

DO $$
DECLARE
    target_admin_email TEXT := 'admin@alphatails.in';      -- << CHANGE TO YOUR ADMIN EMAIL
    target_admin_password TEXT := 'AdminAlphaTails2026!';  -- << CHANGE TO YOUR ADMIN PASSWORD
    admin_uuid UUID := gen_random_uuid();
    encrypted_pw TEXT;
    existing_user_id UUID;
BEGIN
    -- Check if user already exists in auth.users
    SELECT id INTO existing_user_id FROM auth.users WHERE email = target_admin_email;

    encrypted_pw := crypt(target_admin_password, gen_salt('bf'));

    IF existing_user_id IS NULL THEN
        -- Create new user in auth.users
        INSERT INTO auth.users (
            id,
            instance_id,
            aud,
            role,
            email,
            encrypted_password,
            email_confirmed_at,
            raw_app_meta_data,
            raw_user_meta_data,
            created_at,
            updated_at
        ) VALUES (
            admin_uuid,
            '00000000-0000-0000-0000-000000000000',
            'authenticated',
            'authenticated',
            target_admin_email,
            encrypted_pw,
            now(),
            '{"provider": "email", "providers": ["email"], "role": "admin"}'::jsonb,
            '{"full_name": "Clinic Administrator", "role": "admin"}'::jsonb,
            now(),
            now()
        );

        -- Create or update customer_profiles with role = 'admin'
        INSERT INTO public.customer_profiles (
            id,
            full_name,
            email,
            role
        ) VALUES (
            admin_uuid,
            'Clinic Administrator',
            target_admin_email,
            'admin'
        )
        ON CONFLICT (id) DO UPDATE SET 
            role = 'admin',
            email = target_admin_email;

        RAISE NOTICE 'SUCCESS: New Admin account created for %', target_admin_email;
    ELSE
        -- Update existing user password and elevate to admin
        UPDATE auth.users
        SET 
            encrypted_password = encrypted_pw,
            email_confirmed_at = COALESCE(email_confirmed_at, now()),
            raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb,
            raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb,
            updated_at = now()
        WHERE id = existing_user_id;

        UPDATE public.customer_profiles
        SET 
            role = 'admin',
            email = target_admin_email
        WHERE id = existing_user_id;

        RAISE NOTICE 'SUCCESS: Existing user % elevated to Admin with new password.', target_admin_email;
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- VERIFICATION QUERY: Run this to see all registered Admins
-- ------------------------------------------------------------------------------
SELECT 
    u.id,
    u.email,
    u.raw_app_meta_data->>'role' AS jwt_role,
    p.role AS profile_role,
    u.created_at
FROM auth.users u
LEFT JOIN public.customer_profiles p ON u.id = p.id
WHERE p.role = 'admin' OR u.raw_app_meta_data->>'role' = 'admin';
