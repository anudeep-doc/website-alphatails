-- Add per-phone daily OTP cap tracking to public.whatsapp_otps
ALTER TABLE public.whatsapp_otps
    ADD COLUMN IF NOT EXISTS daily_count INT NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS daily_date DATE NOT NULL DEFAULT CURRENT_DATE;
