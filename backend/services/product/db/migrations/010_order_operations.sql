CREATE TABLE checkout_order_fulfilment (
  order_reference uuid PRIMARY KEY REFERENCES checkout_orders (reference),
  status text NOT NULL CHECK (status IN (
    'preparing', 'ready_for_collection', 'dispatched', 'collected', 'delivered'
  )),
  version integer NOT NULL CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE checkout_order_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_reference uuid NOT NULL REFERENCES checkout_orders (reference),
  actor text NOT NULL CHECK (length(btrim(actor)) BETWEEN 1 AND 255),
  action text NOT NULL CHECK (action IN (
    'order.fulfilment.updated', 'order.payment.reconciliation_requested'
  )),
  request_key uuid NOT NULL UNIQUE,
  request_fingerprint text NOT NULL CHECK (length(request_fingerprint) = 64),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 4 AND 300),
  before_state jsonb NOT NULL CHECK (jsonb_typeof(before_state) IN ('object', 'null')),
  after_state jsonb NOT NULL CHECK (jsonb_typeof(after_state) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX checkout_order_admin_audit_recent
  ON checkout_order_admin_audit (order_reference, created_at DESC, id DESC);
