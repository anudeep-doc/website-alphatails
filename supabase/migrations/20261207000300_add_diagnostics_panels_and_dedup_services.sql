-- ==============================================================================
-- AlphaTails Migration 20261207000300: Clean up junk/blank services,
-- enforce non-blank service names, and restrict Diagnostics to the 9 canonical
-- ALL-CAPS panels without duplicates.
-- ==============================================================================

-- 1. Remove rows whose category or name is NULL or blank/whitespace-only
DELETE FROM public.services
WHERE name IS NULL
   OR length(btrim(name)) = 0
   OR category IS NULL
   OR length(btrim(category)) = 0;

-- 2. Normalize leading/trailing whitespace on category and name
UPDATE public.services
SET category = btrim(category),
    name = btrim(name)
WHERE category IS DISTINCT FROM btrim(category)
   OR name IS DISTINCT FROM btrim(name);

-- 3. Deactivate junk/test rows and any non-canonical Diagnostics rows
UPDATE public.services
SET is_active = false
WHERE lower(btrim(name)) IN ('doomsday', 'aa', 'avengers')
   OR (
       lower(btrim(category)) = 'diagnostics'
       AND upper(btrim(name)) NOT IN (
           'VIRAL MARKER PANEL',
           'TICK FEVER PANEL',
           'CBC',
           'LFT',
           'KFT',
           'LP',
           'TOTAL PROFILE',
           'ULTRA SONOGRAPHY',
           'X-RAY'
       )
   );

-- 4. Force canonical Diagnostics names to ALL CAPS and normalize category casing
UPDATE public.services
SET category = 'Diagnostics',
    name = upper(btrim(name))
WHERE lower(btrim(category)) = 'diagnostics'
  AND upper(btrim(name)) IN (
      'VIRAL MARKER PANEL',
      'TICK FEVER PANEL',
      'CBC',
      'LFT',
      'KFT',
      'LP',
      'TOTAL PROFILE',
      'ULTRA SONOGRAPHY',
      'X-RAY'
  )
  AND (
      category IS DISTINCT FROM 'Diagnostics'
      OR name IS DISTINCT FROM upper(btrim(name))
  );

-- 5. Deduplicate rows with matching (category, name) case-insensitively,
--    keeping the most relevant active/recent row and deactivating older dupes.
WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (
               PARTITION BY lower(btrim(category)), lower(btrim(name))
               ORDER BY is_active DESC, created_at DESC NULLS LAST, id DESC
           ) AS rn
    FROM public.services
)
UPDATE public.services s
SET is_active = false
FROM ranked r
WHERE s.id = r.id
  AND r.rn > 1
  AND s.is_active = true;

-- 6. Prevent blank/whitespace-only service names or categories in the future
ALTER TABLE public.services
    DROP CONSTRAINT IF EXISTS services_non_blank_name_check;
ALTER TABLE public.services
    ADD CONSTRAINT services_non_blank_name_check
    CHECK (length(btrim(name)) > 0 AND length(btrim(category)) > 0);

-- 7. Enforce uniqueness across active services by (category, name) case-insensitively
CREATE UNIQUE INDEX IF NOT EXISTS idx_services_active_cat_name_unique
    ON public.services (lower(btrim(category)), lower(btrim(name)))
    WHERE is_active = true;

-- 8. Ensure all 9 canonical Diagnostics items exist and are active in ALL CAPS
WITH canonical_diagnostics(name, price) AS (
    VALUES
        ('VIRAL MARKER PANEL', 1200),
        ('TICK FEVER PANEL', 1200),
        ('CBC', 350),
        ('LFT', 500),
        ('KFT', 500),
        ('LP', 500),
        ('TOTAL PROFILE', 1500),
        ('ULTRA SONOGRAPHY', 1200),
        ('X-RAY', 800)
)
INSERT INTO public.services (category, name, price, is_active)
SELECT 'Diagnostics', cd.name, cd.price, true
FROM canonical_diagnostics cd
WHERE NOT EXISTS (
    SELECT 1
    FROM public.services s
    WHERE lower(btrim(s.category)) = 'diagnostics'
      AND upper(btrim(s.name)) = cd.name
      AND s.is_active = true
);
