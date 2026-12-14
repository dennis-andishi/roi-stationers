CREATE TABLE checkout_quotes (
  reference uuid PRIMARY KEY,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object')
);

CREATE INDEX checkout_quotes_expires_at ON checkout_quotes (expires_at);
