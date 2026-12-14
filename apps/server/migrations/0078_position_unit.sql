-- Einheit je Belegposition (Entscheid 14.12.2026): wählbar aus den Einheiten (Nachschlagetabelle article.unit),
-- vorbelegt aus der Artikelvariante. Bestehende Artikelpositionen übernehmen die Einheit ihrer Variante.
ALTER TABLE receipt_position ADD COLUMN unit_id uuid REFERENCES lookup_value(id);
UPDATE receipt_position p SET unit_id = v.unit_id FROM article_variant v WHERE v.id = p.variant_id AND p.unit_id IS NULL;

-- Standard-Einheiten: die bisherigen (cm, Tag, Monat, Jahr, KG, GB, TB, Stück) bleiben, dazu „Stunde“
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
VALUES (gen_random_uuid(), 'article.unit', 'Stunde', 'stunde', 8)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
