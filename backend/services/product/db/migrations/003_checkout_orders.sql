CREATE TABLE checkout_orders (
  reference uuid PRIMARY KEY,
  quote_reference uuid NOT NULL UNIQUE REFERENCES checkout_quotes (reference),
  request_key uuid NOT NULL UNIQUE,
  request_fingerprint text NOT NULL CHECK (length(request_fingerprint) = 64),
  guest_contact jsonb NOT NULL CHECK (jsonb_typeof(guest_contact) = 'object'),
  fulfilment jsonb NOT NULL CHECK (jsonb_typeof(fulfilment) = 'object'),
  delivery_address text,
  policy_version text NOT NULL,
  currency text NOT NULL CHECK (currency = 'KES'),
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor >= 0),
  fulfilment_fee_minor bigint NOT NULL CHECK (fulfilment_fee_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor = subtotal_minor + fulfilment_fee_minor),
  status text NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'expired')),
  created_at timestamptz NOT NULL,
  reservation_expires_at timestamptz NOT NULL CHECK (reservation_expires_at > created_at),
  released_at timestamptz,
  CHECK ((released_at IS NULL) = (status = 'pending_payment'))
);

CREATE INDEX checkout_orders_pending_expiry
  ON checkout_orders (reservation_expires_at, reference) WHERE status = 'pending_payment';

CREATE TABLE checkout_order_lines (
  order_reference uuid NOT NULL REFERENCES checkout_orders (reference),
  product_id integer NOT NULL REFERENCES catalogue_products (id),
  sku text NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  unit_price_minor integer NOT NULL CHECK (unit_price_minor >= 0),
  line_total_minor bigint NOT NULL CHECK (line_total_minor = unit_price_minor::bigint * quantity),
  PRIMARY KEY (order_reference, product_id)
);
