-- Beleg als anderen Typ duplizieren (Regel 165, 29.12.2026): Ursprungsbeleg der Kopie, für den Verweis in beiden Belegen.
ALTER TABLE receipt ADD COLUMN source_receipt_id uuid REFERENCES receipt(id) ON DELETE SET NULL;
CREATE INDEX receipt_source_idx ON receipt (source_receipt_id) WHERE source_receipt_id IS NOT NULL;
