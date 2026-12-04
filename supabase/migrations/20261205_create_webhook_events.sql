-- ==============================================================================
-- ALPHATAILS: DURABLE WEBHOOK IDEMPOTENCY TABLE (public.webhook_events)
-- Stores processed Cashfree webhook event/idempotency keys so retries across
-- Cloudflare Worker isolates are deduplicated durably.
-- Strictly accessible only by server-side service_role.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.webhook_events (
    idempotency_key TEXT PRIMARY KEY,
    event_type TEXT,
    order_id TEXT,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_processed_at
    ON public.webhook_events (processed_at);

ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "webhook_events_service_role_all" ON public.webhook_events;
CREATE POLICY "webhook_events_service_role_all"
ON public.webhook_events
FOR ALL
USING ((SELECT auth.role()) = 'service_role')
WITH CHECK ((SELECT auth.role()) = 'service_role');

-- Purge helper for rows older than 24h+ (schedule hourly via Supabase pg_cron:
--   SELECT cron.schedule('purge-webhook-events', '0 * * * *', $$SELECT public.purge_old_webhook_events();$$);
-- )
CREATE OR REPLACE FUNCTION public.purge_old_webhook_events(retention INTERVAL DEFAULT INTERVAL '24 hours')
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    deleted_count INTEGER;
BEGIN
    DELETE FROM public.webhook_events
    WHERE processed_at < NOW() - retention;
    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$;
