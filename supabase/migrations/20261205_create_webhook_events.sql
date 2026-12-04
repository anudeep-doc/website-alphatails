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

ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "webhook_events_service_role_all" ON public.webhook_events;
CREATE POLICY "webhook_events_service_role_all"
ON public.webhook_events
FOR ALL
USING ((SELECT auth.role()) = 'service_role')
WITH CHECK ((SELECT auth.role()) = 'service_role');
