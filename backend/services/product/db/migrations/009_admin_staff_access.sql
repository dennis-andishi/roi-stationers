CREATE TABLE catalogue_admin_staff (
  identity_subject text PRIMARY KEY CHECK (length(btrim(identity_subject)) BETWEEN 1 AND 255),
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
  role text NOT NULL CHECK (role IN (
    'admin', 'merchandiser', 'stock_manager', 'order_operator', 'finance_operator'
  )),
  active boolean NOT NULL DEFAULT true,
  provisioned_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX catalogue_admin_staff_active_role
  ON catalogue_admin_staff (role, email)
  WHERE active;

CREATE TABLE catalogue_admin_staff_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  identity_subject text NOT NULL,
  actor_subject text NOT NULL,
  action text NOT NULL CHECK (action IN ('staff.granted', 'staff.role_changed', 'staff.revoked')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 4 AND 300),
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX catalogue_admin_staff_audit_subject_created
  ON catalogue_admin_staff_audit (identity_subject, created_at DESC);
