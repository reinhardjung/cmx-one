-- Standard-Kontaktkategorien und -stufen (Entscheid 14.12.2026): Lieferant, Reseller, Kunde, Mitarbeiter; A, B, C.
-- In den Nachschlagetabellen änderbar; vorhandene Einträge bleiben unverändert.
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'contact.category', d.label, lower(d.label), d.ord
FROM (VALUES ('Lieferant', 0), ('Reseller', 1), ('Kunde', 2), ('Mitarbeiter', 3)) AS d(label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

-- Standard-Kontaktstufen (Entscheid 14.12.2026) mit Beschreibung
INSERT INTO lookup_value (id, type, label, normalized, sort_order, description)
SELECT gen_random_uuid(), 'contact.level', d.label, lower(d.label), d.ord, d.descr
FROM (VALUES ('A', 0, 'Sehr guter Kunde'), ('B', 1, 'Angenehmer Kunde'), ('C', 2, 'Ausbaufähig')) AS d(label, ord, descr)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
