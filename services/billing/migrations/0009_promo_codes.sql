-- Promo codes: a discount with a code a family (or staff) enters once per student; optionally limited in how many students may use it.
ALTER TABLE discount_rules ADD COLUMN max_uses int CHECK (max_uses IS NULL OR max_uses > 0);
CREATE UNIQUE INDEX discount_promo_code ON discount_rules (tenant_id, upper(promo_code)) WHERE promo_code IS NOT NULL AND deleted_at IS NULL;
