ALTER TABLE checkout_orders
  DROP CONSTRAINT checkout_orders_status_check,
  ADD CONSTRAINT checkout_orders_status_check CHECK (status IN ('pending_payment', 'confirmed', 'expired')),
  ADD COLUMN lookup_seed uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN confirmed_at timestamptz,
  ADD CONSTRAINT checkout_orders_confirmation_check
    CHECK ((confirmed_at IS NOT NULL) = (status = 'confirmed') AND confirmed_at >= created_at);
