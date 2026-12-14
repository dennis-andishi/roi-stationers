ALTER TABLE catalogue_products
  ADD COLUMN merchandising_approval jsonb,
  ADD CONSTRAINT catalogue_products_approval_object
    CHECK (merchandising_approval IS NULL OR jsonb_typeof(merchandising_approval) = 'object');
