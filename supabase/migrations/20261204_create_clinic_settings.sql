-- Create public.clinic_settings for storing delivery pricing & clinic configuration
CREATE TABLE IF NOT EXISTS public.clinic_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.clinic_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "clinic_settings_select_policy" ON public.clinic_settings;
CREATE POLICY "clinic_settings_select_policy"
ON public.clinic_settings FOR SELECT
USING (true);

DROP POLICY IF EXISTS "clinic_settings_service_role_write" ON public.clinic_settings;
CREATE POLICY "clinic_settings_service_role_write"
ON public.clinic_settings FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');
