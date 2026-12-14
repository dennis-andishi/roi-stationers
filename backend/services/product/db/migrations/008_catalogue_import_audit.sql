ALTER TABLE catalogue_admin_audit
  DROP CONSTRAINT catalogue_admin_audit_action_check,
  ADD CONSTRAINT catalogue_admin_audit_action_check
    CHECK (action IN ('product.updated', 'stock.adjusted', 'catalogue.imported'));
