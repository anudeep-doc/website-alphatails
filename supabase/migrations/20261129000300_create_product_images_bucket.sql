-- ==============================================================================
-- ALPHATAILS: PRODUCT IMAGES STORAGE BUCKET & RLS POLICIES
-- Run in Supabase SQL Editor if you want to use Supabase Storage for product photos:
-- https://supabase.com/dashboard/project/hknuzqtfqpfulsgaqnhh/sql
-- ==============================================================================

-- 1. Create public storage bucket for product images if it does not exist
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'product-images',
    'product-images',
    true,
    5242880, -- 5 MB limit
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE 
SET public = true,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

-- 2. Allow public read access so customers on shop.html can view product photos
DROP POLICY IF EXISTS "Public Read Product Images" ON storage.objects;
CREATE POLICY "Public Read Product Images"
ON storage.objects FOR SELECT
USING (bucket_id = 'product-images');

-- 3. Allow only authenticated admins and service_role to upload product images
DROP POLICY IF EXISTS "Allow Upload Product Images" ON storage.objects;
DROP POLICY IF EXISTS "Admin Upload Product Images" ON storage.objects;
CREATE POLICY "Admin Upload Product Images"
ON storage.objects FOR INSERT
WITH CHECK (
    bucket_id = 'product-images'
    AND ((SELECT public.is_admin()) OR (SELECT auth.role()) = 'service_role')
);

-- 4. Allow only authenticated admins and service_role to update product images
DROP POLICY IF EXISTS "Allow Update Product Images" ON storage.objects;
DROP POLICY IF EXISTS "Admin Update Product Images" ON storage.objects;
CREATE POLICY "Admin Update Product Images"
ON storage.objects FOR UPDATE
USING (
    bucket_id = 'product-images'
    AND ((SELECT public.is_admin()) OR (SELECT auth.role()) = 'service_role')
);

-- 5. Allow only authenticated admins and service_role to delete product images
DROP POLICY IF EXISTS "Admin Delete Product Images" ON storage.objects;
CREATE POLICY "Admin Delete Product Images"
ON storage.objects FOR DELETE
USING (
    bucket_id = 'product-images'
    AND ((SELECT public.is_admin()) OR (SELECT auth.role()) = 'service_role')
);
