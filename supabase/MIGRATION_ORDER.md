# AlphaTails Supabase Migration Order

All migrations in `supabase/migrations/` use unique 14-digit `YYYYMMDDHHMMSS` timestamps so `supabase db push` and alphabetical runners execute them in exact dependency order.

## Principle: Additive-First, Lock-Last

1. **Additive schema, tables, columns, indexes, and triggers** are applied first while existing client/server code continues running without downtime.
2. **Server-side API endpoints** (`/api/payments/create-order`, `/api/consultations`, `/api/profile/update-phone`, `/api/products`, `/api/services`, `/api/slots`, `/api/delivery-config`) are deployed before or alongside the lock migrations.
3. **RLS & `REVOKE` lock migrations** run last so direct browser writes are blocked only after all server-side paths and columns exist.

---

## Intended Run Sequence

### Phase 1 — Initial Schema & Advisor Baseline (`20261129*`)
1. `20261129000100_init_schema.sql` — Base tables (`customer_profiles`, `pets`, `services`, `products`, `bookings`, `doctor_consultations`, `shop_orders`, etc.) and `handle_new_user()` trigger.
2. `20261129000200_create_grooming_slots_and_blocks.sql` — `grooming_slots` and `slot_blocks` tables.
3. `20261129000300_create_product_images_bucket.sql` — Storage bucket & policies for product images.
4. `20261129000400_admin_auth_setup.sql` — Admin auth helper setup.
5. `20261129000500_elevate_alphatails_admin.sql` — Elevate initial admin account.
6. `20261129000600_auto_confirm_customers.sql` — Auto-confirm customer profiles.
7. `20261129000700_admin_sync_policies.sql` — Initial admin sync policies.
8. `20261129000800_fix_security_performance_advisors.sql` — Security/performance advisor fixes.
9. `20261129000900_fix_rls_always_true_and_security_definer.sql` — Tighten permissive RLS policies.
10. `20261129001000_clean_all_advisors_final.sql` — Consolidated baseline RLS policies & `is_admin()`.

### Phase 2 — Feature Additions (`20261202*`)
11. `20261202000100_add_product_weight_mfd_exp.sql` — Product `weight`, `mfd_date`, `exp_date` columns.
12. `20261202000200_create_app_logs.sql` — `app_logs` observability table.
13. `20261202000300_create_whatsapp_otps.sql` — `whatsapp_otps` table.
14. `20261202000400_create_refunds.sql` — `refunds` table.
15. `20261202000500_unique_booking_slot.sql` — Initial active booking slot index.
16. `20261202000600_create_slots_and_blocks_with_category.sql` — `service_category` on `slot_blocks`.

### Phase 3 — Settings & Boarding Services (`20261204*`)
17. `20261204000100_create_clinic_settings.sql` — `clinic_settings` key/value table.
18. `20261204000200_seed_boarding_services.sql` — Seed per-day Boarding services.

### Phase 4 — Security Hardening: Additive-First, Lock-Last (`20261205*`)
**Additive:**
19. `20261205000100_create_webhook_events.sql` — Durable `webhook_events` idempotency table & purge helper.
20. `20261205000200_whatsapp_otp_daily_cap.sql` — Daily OTP rate-limit index on `whatsapp_otps`.
21. `20261205000300_shop_orders_columns.sql` — Add `cashfree_order_id`, `order_sms_sent`, `order_expiry_time`, and expiry-based `purge_stale_pending_orders()`.
22. `20261205000400_bookings_columns.sql` — Add `cashfree_order_id`, `payment_mode`, `service_price`, `amount_paid`, `service_category`, `order_expiry_time`; update `idx_bookings_slot_capacity_unique`; seed `boarding_capacity`; add race-safe `enforce_boarding_capacity_cap()` trigger; add expiry-based `purge_stale_pending_bookings()`.

**Locks (run after additive + server endpoints):**
23. `20261205000500_lock_shop_orders_rls.sql` — Revoke direct `anon`/`authenticated` writes on `shop_orders`.
24. `20261205000600_lock_bookings_rls.sql` — Revoke direct `anon`/`authenticated` writes on `bookings`.
25. `20261205000700_lock_customer_profiles_role.sql` — Lock `customer_profiles.role` via RLS + `SECURITY INVOKER` `prevent_customer_role_escalation()` trigger.
26. `20261205000800_lock_customer_profiles_phone.sql` — Enforce `UNIQUE(phone)` on `customer_profiles` + `SECURITY INVOKER` `prevent_customer_contact_tampering()` trigger (phone updates via `/api/profile/update-phone`).
27. `20261205000900_lock_admin_tables_rls.sql` — Revoke direct `anon`/`authenticated` writes on `products`, `services`, `clinic_settings`, `grooming_slots`, `slot_blocks`.
28. `20261205001000_lock_doctor_consultations_rls.sql` — Dynamically drop all legacy policies on `doctor_consultations` and restrict inserts/updates to `service_role` (`/api/consultations`).
29. `20261205001100_seed_vet_at_home_service.sql` — Seed `Vet at Home Visit` into `public.services` for Admin pricing sync and server-side checkout.
30. `20261205001200_sync_full_service_catalog.sql` — Deactivate `Tick Treatment` (`De-tick`) & superseded generic rows; seed `Diagnostics` (`CBC`, `LFT`, `KFT`, `LP`, `TOTAL PROFILE`, `ULTRA SONOGRAPHY`, `X-RAY`) and full 56-service catalog into `public.services`.
31. `20261205001300_seed_dhppirl_vaccine.sql` — Seed `Dog Vaccination - DHPPI+RL(Combined Vaccine)` (₹1499) into `public.services`.

### Phase 5 — Performance & DPDP Compliance (`20261207*`)
32. `20261207000100_performance_indexes.sql` — Composite performance indexes for orders, bookings, consultations, and products.
33. `20261207000200_dpdp_compliance_tables_and_rls.sql` — Tighten legacy RLS policies (`pets`, `customer_pets`, `orders`, `order_items`, `payments`), add `consent_records`, immutable `audit_logs`, `grievance_requests`, TTL purge helpers, and GST-preserving `anonymize_customer_account()`.
34. `20261207000300_add_diagnostics_panels_and_dedup_services.sql` — Deduplicate `public.services`, enforce `idx_services_active_cat_name_unique`, and seed `VIRAL MARKER PANEL` & `TICK FEVER PANEL` under `Diagnostics`.
