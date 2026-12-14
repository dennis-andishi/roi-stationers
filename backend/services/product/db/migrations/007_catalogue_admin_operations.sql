ALTER TABLE catalogue_products
  ADD COLUMN admin_version integer NOT NULL DEFAULT 1 CHECK (admin_version > 0);

ALTER TABLE catalogue_inventory
  ADD COLUMN admin_version integer NOT NULL DEFAULT 1 CHECK (admin_version > 0);

CREATE TABLE catalogue_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor text NOT NULL,
  action text NOT NULL CHECK (action IN ('product.updated', 'stock.adjusted')),
  product_id integer NOT NULL REFERENCES catalogue_products (id),
  reason text NOT NULL,
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX catalogue_admin_audit_product_created
  ON catalogue_admin_audit (product_id, created_at DESC);
