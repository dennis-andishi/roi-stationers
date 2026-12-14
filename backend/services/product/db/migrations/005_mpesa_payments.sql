CREATE TABLE mpesa_payment_attempts (
  id uuid PRIMARY KEY,
  order_reference uuid NOT NULL REFERENCES checkout_orders (reference),
  account_reference text NOT NULL UNIQUE,
  callback_hash text NOT NULL CHECK (length(callback_hash) = 64),
  phone text NOT NULL CHECK (phone ~ '^254[17][0-9]{8}$'),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0 AND amount_minor % 100 = 0),
  state text NOT NULL CHECK (state IN ('starting', 'pending', 'unknown', 'failed', 'review', 'succeeded')),
  merchant_request_id text,
  checkout_request_id text UNIQUE,
  receipt text UNIQUE,
  result_code integer,
  review_reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_checked_at timestamptz,
  CHECK ((merchant_request_id IS NULL) = (checkout_request_id IS NULL)),
  CHECK (state <> 'succeeded' OR (receipt IS NOT NULL AND result_code = 0))
);

CREATE UNIQUE INDEX mpesa_one_unresolved_attempt
  ON mpesa_payment_attempts (order_reference) WHERE state <> 'failed';
CREATE INDEX mpesa_order_attempts ON mpesa_payment_attempts (order_reference, created_at DESC);

CREATE TABLE mpesa_callback_events (
  attempt_id uuid NOT NULL REFERENCES mpesa_payment_attempts (id),
  fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
  event jsonb NOT NULL CHECK (jsonb_typeof(event) = 'object'),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (attempt_id, fingerprint)
);
