-- Bereich „Inventar“ (17.12.2026): mehr Gerätestatus, Sets mit eigener Nummer (QR-Etikett), Verkauf als Übergabe-Art
-- und Mitarbeiter als Empfänger einer Ausgabe.

-- Gerätestatus: zusätzlich verkauft, in Reparatur, verloren, Daten gelöscht, entsorgt
ALTER TABLE inventory_item DROP CONSTRAINT IF EXISTS inventory_item_part_status_check;
ALTER TABLE inventory_item ADD CONSTRAINT inventory_item_part_status_check
  CHECK (part_status IN ('stock','lent','sold','repair','defective','lost','stolen','wiped','disposed'));

-- Sets (bisher „Geräte“): fortlaufende Nummer SET-00001 für Etikett und Scanner; bestehende Sets erhalten sie jetzt
CREATE SEQUENCE IF NOT EXISTS inventory_set_number_seq;
ALTER TABLE inventory_device ADD COLUMN set_number text;
UPDATE inventory_device SET set_number = 'SET-' || lpad(nextval('inventory_set_number_seq')::text, 5, '0')
 WHERE id IN (SELECT id FROM inventory_device ORDER BY created_at, id);
ALTER TABLE inventory_device
  ALTER COLUMN set_number SET DEFAULT ('SET-' || lpad(nextval('inventory_set_number_seq')::text, 5, '0')),
  ALTER COLUMN set_number SET NOT NULL,
  ADD CONSTRAINT inventory_device_set_number_key UNIQUE (set_number);

-- Übergaben: Verkauf und Mitarbeiter als Empfänger
ALTER TABLE inventory_handover DROP CONSTRAINT IF EXISTS inventory_handover_kind_check;
ALTER TABLE inventory_handover ADD CONSTRAINT inventory_handover_kind_check CHECK (kind IN ('issue','sale','return'));
ALTER TABLE inventory_handover ADD COLUMN user_id uuid REFERENCES app_user(id);

CREATE INDEX IF NOT EXISTS inventory_item_contact_idx ON inventory_item(contact_id) WHERE contact_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS inventory_item_assigned_idx ON inventory_item(assigned_to_user_id) WHERE assigned_to_user_id IS NOT NULL AND deleted_at IS NULL;
