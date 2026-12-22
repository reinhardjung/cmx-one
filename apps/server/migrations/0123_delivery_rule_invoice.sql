-- Wiederkehrender Versand (Reiny 22.12.2026): je Termin wahlweise eine neue Rechnung aus dem Beleg als Vorlage;
-- zusätzlich halbjährlich und „alle 5 Minuten“ (Test, nur Administration, endet nach 12 Versänden).
ALTER TABLE receipt_delivery_rule DROP CONSTRAINT IF EXISTS receipt_delivery_rule_frequency_check;
ALTER TABLE receipt_delivery_rule ADD CONSTRAINT receipt_delivery_rule_frequency_check
  CHECK (frequency IN ('never','daily','weekly','monthly','quarterly','halfyearly','yearly','every5min'));
ALTER TABLE receipt_delivery_rule ADD COLUMN mode text NOT NULL DEFAULT 'resend' CHECK (mode IN ('resend','invoice'));
ALTER TABLE receipt_delivery_rule ADD COLUMN runs int NOT NULL DEFAULT 0 CHECK (runs >= 0);
-- Automatisch erstellte Rechnung → Ursprungsbeleg (Vorlage), Link im Beleg
ALTER TABLE receipt ADD COLUMN template_receipt_id uuid REFERENCES receipt(id) ON DELETE SET NULL;
CREATE INDEX receipt_template_idx ON receipt (template_receipt_id) WHERE template_receipt_id IS NOT NULL;
