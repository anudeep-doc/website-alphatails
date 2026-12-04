-- ==============================================================================
-- LOCK ADMIN-MANAGED TABLES: Revoke direct anon/authenticated writes on
-- products, services, clinic_settings, grooming_slots, and slot_blocks.
-- Public SELECT remains intact; all admin writes go through service_role APIs.
-- ==============================================================================

REVOKE INSERT, UPDATE, DELETE ON public.products FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.services FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.clinic_settings FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.grooming_slots FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.slot_blocks FROM anon, authenticated;
