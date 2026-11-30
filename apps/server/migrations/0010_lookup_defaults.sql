-- Standard-Nachschlagewerte aus CMX One (Altversion, apps/business/migrations 005, 008, 010, 032–034, 048, 059).
-- Nur für bereits vorhandene Typen; bestehende Werte bleiben unverändert (ON CONFLICT … DO NOTHING).
-- Werte, die ein Administrator später löscht, kommen nicht zurück (Migration läuft genau einmal).
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), d.type, d.label, lower(regexp_replace(btrim(d.label), '\s+', ' ', 'g')), d.ord
FROM (VALUES
  -- Kontakte
  ('contact.salutation', 'Herr', 0), ('contact.salutation', 'Frau', 1), ('contact.salutation', 'Divers', 2),
  ('contact.legalForm', 'GmbH', 0), ('contact.legalForm', 'AG', 1), ('contact.legalForm', 'Einzelfirma', 2),
  ('contact.legalForm', 'Verein', 3), ('contact.legalForm', 'Stiftung', 4),
  ('contact.relationType', 'Mitarbeiter', 0), ('contact.relationType', 'Geschäftsführer', 1),
  ('contact.relationType', 'Ansprechpartner', 2), ('contact.relationType', 'Tochterunternehmen', 3),
  ('contact.relationType', 'Partner', 4), ('contact.relationType', 'Familie', 5),
  -- Artikel
  ('article.type', 'Abo', 0), ('article.type', 'Download', 1), ('article.type', 'Lizenz', 2),
  ('article.type', 'Lohn', 3), ('article.type', 'Reseller', 4),
  ('article.category', 'Administration', 0), ('article.category', 'Beratung', 1), ('article.category', 'Büromaterial', 2),
  ('article.category', 'Hardware', 3), ('article.category', 'Programmierung', 4), ('article.category', 'Schulung', 5),
  ('article.category', 'Software', 6), ('article.category', 'Support', 7), ('article.category', 'Wartung', 8),
  ('article.brand', 'Hewlett-Packard', 0), ('article.brand', 'Hewlett Packard Enterprise', 1), ('article.brand', 'Cisco', 2),
  ('article.brand', 'Dell Technologies', 3), ('article.brand', 'Lenovo', 4), ('article.brand', 'Fujitsu', 5),
  ('article.brand', 'Brother', 6),
  ('article.unit', 'cm', 0), ('article.unit', 'Tag', 1), ('article.unit', 'Monat', 2), ('article.unit', 'Jahr', 3),
  ('article.unit', 'KG', 4), ('article.unit', 'GB', 5), ('article.unit', 'TB', 6), ('article.unit', 'Stück', 7),
  -- Inventar
  ('inventory.category', 'Notebook', 0), ('inventory.category', 'Server', 1), ('inventory.category', 'Monitor', 2),
  ('inventory.category', 'Tastatur', 3),
  ('inventory.manufacturer', 'Apple', 0), ('inventory.manufacturer', 'Dell', 1), ('inventory.manufacturer', 'Lenovo', 2),
  ('inventory.status', 'Verfügbar', 0), ('inventory.status', 'Lager', 1), ('inventory.status', 'Zugewiesen', 2),
  ('inventory.status', 'Verliehen', 3), ('inventory.status', 'Defekt', 4), ('inventory.status', 'Gestohlen', 5),
  ('inventory.status', 'Ausgemustert', 6),
  ('inventory.condition', 'Neu', 0), ('inventory.condition', 'Gut', 1), ('inventory.condition', 'Gebraucht', 2),
  ('inventory.condition', 'Beschädigt', 3),
  ('inventory.os', 'Linux', 0), ('inventory.os', 'Windows', 1), ('inventory.os', 'Apple', 2)
) AS d(type, label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
