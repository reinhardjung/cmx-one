-- Set-Nummern im Format DV-JJ-NNNN (Entscheid 17.12.2026), z. B. DV-26-0008: JJ = Jahr der Erfassung,
-- NNNN = fortlaufend über alle Jahre, vierstellig. Bestehende Sets werden gelöscht (Freigabe des Inhabers);
-- ihre Geräte bleiben erhalten, nur ohne Set. Übergaben bleiben, verweisen aber auf kein Set mehr.
UPDATE inventory_item SET device_id = NULL, version = version + 1, updated_at = now() WHERE device_id IS NOT NULL;
UPDATE inventory_handover SET device_id = NULL, version = version + 1, updated_at = now() WHERE device_id IS NOT NULL;
DELETE FROM inventory_device;

CREATE SEQUENCE IF NOT EXISTS inventory_dv_number_seq;
ALTER TABLE inventory_device ALTER COLUMN set_number SET DEFAULT (
  'DV-' || to_char(now() AT TIME ZONE 'Europe/Zurich', 'YY') || '-' || lpad(nextval('inventory_dv_number_seq')::text, 4, '0')
);
DROP SEQUENCE IF EXISTS inventory_set_number_seq;
