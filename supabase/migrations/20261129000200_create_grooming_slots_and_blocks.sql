-- ==============================================================================
-- Migration: Grooming Time Slots & Admin Schedule Blocker
-- Description:
--   1. Table public.grooming_slots: 4 daily configurable slots (9am, 11am, 3pm, 5pm).
--   2. Table public.slot_blocks: Date/slot specific emergency blocks by admin.
--   3. Secure RLS policies following Supabase Security & Performance best practices.
-- ==============================================================================

-- 1. Daily Grooming Slots Table
CREATE TABLE IF NOT EXISTS public.grooming_slots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slot_time TEXT NOT NULL UNIQUE,     -- e.g. '09:00', '11:00', '15:00', '17:00'
    slot_label TEXT NOT NULL,           -- e.g. '09:00 AM', '11:00 AM', '03:00 PM', '05:00 PM'
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INT DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed Default 4 Grooming Slots
INSERT INTO public.grooming_slots (slot_time, slot_label, is_active, sort_order)
VALUES 
    ('09:00', '09:00 AM', TRUE, 1),
    ('11:00', '11:00 AM', TRUE, 2),
    ('15:00', '03:00 PM', TRUE, 3),
    ('17:00', '05:00 PM', TRUE, 4)
ON CONFLICT (slot_time) DO UPDATE SET
    slot_label = EXCLUDED.slot_label,
    sort_order = EXCLUDED.sort_order;

-- 2. Slot Blocks & Emergency Closure Table
CREATE TABLE IF NOT EXISTS public.slot_blocks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    block_date DATE NOT NULL,
    slot_time TEXT NOT NULL DEFAULT 'ALL', -- 'ALL' for whole day, or specific slot like '09:00'
    reason TEXT NOT NULL DEFAULT 'Emergency / Unavailable',
    blocked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for fast date lookups
CREATE INDEX IF NOT EXISTS idx_slot_blocks_date ON public.slot_blocks(block_date);

-- 3. Enable RLS
ALTER TABLE public.grooming_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slot_blocks ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies for grooming_slots
DROP POLICY IF EXISTS "grooming_slots_select_policy" ON public.grooming_slots;
CREATE POLICY "grooming_slots_select_policy"
ON public.grooming_slots FOR SELECT
USING (true);

DROP POLICY IF EXISTS "grooming_slots_admin_insert" ON public.grooming_slots;
CREATE POLICY "grooming_slots_admin_insert"
ON public.grooming_slots FOR INSERT
WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL 
    AND EXISTS (
        SELECT 1 FROM public.customer_profiles 
        WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
);

DROP POLICY IF EXISTS "grooming_slots_admin_update" ON public.grooming_slots;
CREATE POLICY "grooming_slots_admin_update"
ON public.grooming_slots FOR UPDATE
USING (
    (SELECT auth.uid()) IS NOT NULL 
    AND EXISTS (
        SELECT 1 FROM public.customer_profiles 
        WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
)
WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL 
    AND EXISTS (
        SELECT 1 FROM public.customer_profiles 
        WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
);

DROP POLICY IF EXISTS "grooming_slots_admin_delete" ON public.grooming_slots;
CREATE POLICY "grooming_slots_admin_delete"
ON public.grooming_slots FOR DELETE
USING (
    (SELECT auth.uid()) IS NOT NULL 
    AND EXISTS (
        SELECT 1 FROM public.customer_profiles 
        WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
);

-- 5. RLS Policies for slot_blocks
DROP POLICY IF EXISTS "slot_blocks_select_policy" ON public.slot_blocks;
CREATE POLICY "slot_blocks_select_policy"
ON public.slot_blocks FOR SELECT
USING (true);

DROP POLICY IF EXISTS "slot_blocks_admin_insert" ON public.slot_blocks;
CREATE POLICY "slot_blocks_admin_insert"
ON public.slot_blocks FOR INSERT
WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL 
    AND EXISTS (
        SELECT 1 FROM public.customer_profiles 
        WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
);

DROP POLICY IF EXISTS "slot_blocks_admin_update" ON public.slot_blocks;
CREATE POLICY "slot_blocks_admin_update"
ON public.slot_blocks FOR UPDATE
USING (
    (SELECT auth.uid()) IS NOT NULL 
    AND EXISTS (
        SELECT 1 FROM public.customer_profiles 
        WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
)
WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL 
    AND EXISTS (
        SELECT 1 FROM public.customer_profiles 
        WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
);

DROP POLICY IF EXISTS "slot_blocks_admin_delete" ON public.slot_blocks;
CREATE POLICY "slot_blocks_admin_delete"
ON public.slot_blocks FOR DELETE
USING (
    (SELECT auth.uid()) IS NOT NULL 
    AND EXISTS (
        SELECT 1 FROM public.customer_profiles 
        WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
);
