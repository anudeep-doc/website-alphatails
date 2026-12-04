-- ==============================================================================
-- Migration: Auto-Confirm Customer Signups & Link Profiles
-- Description: 
--   1. Installs a BEFORE INSERT trigger on auth.users to automatically set
--      email_confirmed_at = now().
--      Note: In Supabase Postgres, "confirmed_at" is a generated column that
--      automatically derives from email_confirmed_at.
--      This guarantees newly registered customers immediately receive an active
--      JWT session without getting blocked by "email not confirmed" errors.
--   2. Retroactively confirms any existing users who were stuck in unconfirmed state.
--   3. Synchronizes public.customer_profiles for all auth.users accounts.
-- ==============================================================================

-- 1. Create the auto-confirm trigger function with secure search_path
CREATE OR REPLACE FUNCTION public.auto_confirm_new_users()
RETURNS TRIGGER AS $$
BEGIN
    NEW.email_confirmed_at := COALESCE(NEW.email_confirmed_at, now());
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

-- 2. Attach the BEFORE INSERT trigger to auth.users
DROP TRIGGER IF EXISTS trigger_auto_confirm_new_users ON auth.users;
CREATE TRIGGER trigger_auto_confirm_new_users
    BEFORE INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.auto_confirm_new_users();

-- 3. Retroactively confirm all existing users in auth.users
UPDATE auth.users
SET email_confirmed_at = COALESCE(email_confirmed_at, now())
WHERE email_confirmed_at IS NULL;

-- 4. Ensure customer_profiles exists for every auth.users account
INSERT INTO public.customer_profiles (id, full_name, phone, email, role)
SELECT 
    u.id,
    COALESCE(u.raw_user_meta_data->>'full_name', 'Pet Parent'),
    u.raw_user_meta_data->>'phone',
    u.email,
    COALESCE(u.raw_user_meta_data->>'role', 'customer')
FROM auth.users u
LEFT JOIN public.customer_profiles p ON u.id = p.id
WHERE p.id IS NULL
ON CONFLICT (id) DO NOTHING;
