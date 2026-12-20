-- Belege (Issue 9, 20.12.2026): Rabatt pro Position wahlweise als Betrag („50“ = CHF 50.00) oder in Prozent („10%“).
ALTER TABLE receipt_position ADD COLUMN discount_amount numeric(14,2) CHECK (discount_amount >= 0);
ALTER TABLE receipt_position ADD CONSTRAINT receipt_position_discount_one CHECK (discount_amount IS NULL OR discount_percent IS NULL);
