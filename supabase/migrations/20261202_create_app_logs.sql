-- ==============================================================================
-- ALPHATAILS: CENTRALIZED APPLICATION LOGGING TABLE (public.app_logs)
-- Stores structured client & server warnings/errors for debugging.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.app_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
    source TEXT NOT NULL DEFAULT 'server',
    route TEXT,
    event TEXT,
    message TEXT NOT NULL,
    request_id TEXT,
    page_url TEXT,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_app_logs_created_level
    ON public.app_logs (created_at DESC, level);

ALTER TABLE public.app_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "app_logs_admin_select" ON public.app_logs;
CREATE POLICY "app_logs_admin_select"
ON public.app_logs FOR SELECT
USING (
    (SELECT public.is_admin()) OR (SELECT auth.role()) = 'service_role'
);

DROP POLICY IF EXISTS "app_logs_service_insert" ON public.app_logs;
CREATE POLICY "app_logs_service_insert"
ON public.app_logs FOR INSERT
WITH CHECK (
    (SELECT auth.role()) = 'service_role'
);
