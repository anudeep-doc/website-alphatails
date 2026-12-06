-- Performance indexes for hot storefront, booking, and order queries
CREATE INDEX IF NOT EXISTS idx_products_active_category
  ON public.products (is_active, category);

CREATE INDEX IF NOT EXISTS idx_products_slug
  ON public.products (slug);

CREATE INDEX IF NOT EXISTS idx_bookings_date_status
  ON public.bookings (appointment_date, status);

CREATE INDEX IF NOT EXISTS idx_bookings_user_created
  ON public.bookings (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shop_orders_user_created
  ON public.shop_orders (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shop_orders_order_ref
  ON public.shop_orders (order_ref);

CREATE INDEX IF NOT EXISTS idx_grooming_slots_active_sort
  ON public.grooming_slots (is_active, sort_order);

CREATE INDEX IF NOT EXISTS idx_slot_blocks_date
  ON public.slot_blocks (block_date);

CREATE INDEX IF NOT EXISTS idx_services_active_cat
  ON public.services (is_active, category);
