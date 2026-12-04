-- ==============================================================================
-- ALPHATAILS: ACTIVATE ADMIN ACCOUNT (alphatails.clinic@gmail.com)
-- Run this in the Supabase Dashboard SQL Editor:
-- https://supabase.com/dashboard/project/hknuzqtfqpfulsgaqnhh/sql
-- ==============================================================================

-- 1. Confirm the email and set JWT role to 'admin'
UPDATE auth.users
SET 
    email_confirmed_at = now(),
    raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb,
    raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || '{"role": "admin", "full_name": "Clinic Administrator"}'::jsonb
WHERE email = 'alphatails.clinic@gmail.com';

-- 2. Elevate customer_profiles role to 'admin'
UPDATE public.customer_profiles
SET role = 'admin'
WHERE email = 'alphatails.clinic@gmail.com';

-- 3. Verify that alphatails.clinic@gmail.com is an active Admin
SELECT 
    id,
    email,
    email_confirmed_at,
    raw_app_meta_data->>'role' AS jwt_role,
    raw_user_meta_data->>'role' AS metadata_role
FROM auth.users
WHERE email = 'alphatails.clinic@gmail.com';
