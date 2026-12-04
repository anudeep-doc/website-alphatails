-- ==============================================================================
-- ALPHATAILS: ADD PRODUCT WEIGHT, MFD, AND EXPIRY DATE COLUMNS
-- ==============================================================================

ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS weight TEXT,
    ADD COLUMN IF NOT EXISTS mfd_date DATE,
    ADD COLUMN IF NOT EXISTS exp_date DATE;
