-- Ensure public.grooming_slots and public.slot_blocks exist with service_category support
CREATE TABLE IF NOT EXISTS public.grooming_slots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slot_time TEXT NOT NULL UNIQUE,
    slot_label TEXT NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    sort_order INT DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.grooming_slots (slot_time, slot_label, is_active, sort_order)
VALUES
    ('09:00', '09:00 AM', TRUE, 1),
    ('11:00', '11:00 AM', TRUE, 2),
    ('15:00', '03:00 PM', TRUE, 3),
    ('17:00', '05:00 PM', TRUE, 4)
ON CONFLICT (slot_time) DO UPDATE SET
    slot_label = EXCLUDED.slot_label,
    sort_order = EXCLUDED.sort_order;

CREATE TABLE IF NOT EXISTS public.slot_blocks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    block_date DATE NOT NULL,
    slot_time TEXT NOT NULL DEFAULT 'ALL',
    service_category TEXT NOT NULL DEFAULT 'ALL',
    reason TEXT DEFAULT 'Unavailable due to emergency/clinic closure',
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.slot_blocks
    ADD COLUMN IF NOT EXISTS service_category TEXT NOT NULL DEFAULT 'ALL';

CREATE INDEX IF NOT EXISTS idx_slot_blocks_date ON public.slot_blocks(block_date);
CREATE INDEX IF NOT EXISTS idx_slot_blocks_category ON public.slot_blocks(block_date, service_category);

ALTER TABLE public.grooming_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slot_blocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "grooming_slots_select_policy" ON public.grooming_slots;
CREATE POLICY "grooming_slots_select_policy" ON public.grooming_slots FOR SELECT USING (true);

DROP POLICY IF EXISTS "grooming_slots_admin_all" ON public.grooming_slots;
CREATE POLICY "grooming_slots_admin_all" ON public.grooming_slots FOR ALL
USING (
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
)
WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
);

DROP POLICY IF EXISTS "slot_blocks_select_policy" ON public.slot_blocks;
CREATE POLICY "slot_blocks_select_policy" ON public.slot_blocks FOR SELECT USING (true);

DROP POLICY IF EXISTS "slot_blocks_admin_all" ON public.slot_blocks;
CREATE POLICY "slot_blocks_admin_all" ON public.slot_blocks FOR ALL
USING (
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
)
WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.customer_profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
);
