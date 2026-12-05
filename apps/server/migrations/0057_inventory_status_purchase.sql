-- G20: Inventar hat nur noch zwei Felder – „Status“ (fest: Lager, verliehen, gestohlen, defekt; Übergänge nach O6)
-- und „Zustand“ (pflegbar). Der frei pflegbare Inventarstatus (O5, Vorgabe „Verfügbar“) entfällt. Abweichende
-- Werte gehen nicht verloren: sie werden als Notiz „Früherer Inventarstatus: …“ beim Teil festgehalten.
UPDATE inventory_item i
   SET notes = CASE WHEN btrim(i.notes) = '' THEN '' ELSE i.notes || E'\n' END || 'Früherer Inventarstatus: ' || l.label
  FROM lookup_value l
 WHERE l.id = i.status_id AND l.normalized NOT IN ('verfügbar');
ALTER TABLE inventory_item DROP COLUMN status_id;
DELETE FROM lookup_value WHERE type = 'inventory.status';

-- G21: Kaufdaten, Lieferant und Garantie (Hinweis vor Ablauf)
ALTER TABLE inventory_item
  ADD COLUMN purchase_date date,
  ADD COLUMN purchase_price numeric(14,2) CHECK (purchase_price IS NULL OR purchase_price >= 0),
  ADD COLUMN supplier_contact_id uuid REFERENCES contact(id),
  ADD COLUMN warranty_until date;
CREATE INDEX inventory_item_warranty_idx ON inventory_item(warranty_until) WHERE warranty_until IS NOT NULL AND deleted_at IS NULL;
