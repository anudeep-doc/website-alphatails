-- Create public.refunds table for Admin-initiated Cashfree & UPI refunds
CREATE TABLE IF NOT EXISTS public.refunds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    refund_ref TEXT NOT NULL UNIQUE,
    source_type TEXT NOT NULL CHECK (source_type IN ('shopping', 'grooming', 'consultation')),
    source_id TEXT NOT NULL,
    customer_name TEXT,
    customer_phone TEXT,
    payment_method TEXT,
    upi_id TEXT,
    transaction_ref TEXT,
    refund_amount NUMERIC(10, 2) NOT NULL CHECK (refund_amount > 0),
    reason TEXT NOT NULL,
    gateway TEXT NOT NULL CHECK (gateway IN ('cashfree', 'manual_upi')),
    gateway_refund_id TEXT,
    gateway_status TEXT,
    status TEXT NOT NULL DEFAULT 'Initialized',
    initiated_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refunds_source ON public.refunds (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_refunds_created_at ON public.refunds (created_at DESC);

ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;

-- Service-role / backend only (all Admin portal access goes through /api/payments/refund)
DROP POLICY IF EXISTS "refunds_service_role_only" ON public.refunds;
CREATE POLICY "refunds_service_role_only"
ON public.refunds
FOR ALL
USING (auth.role() = 'service_role')
WITH CHECK (auth.role() = 'service_role');
