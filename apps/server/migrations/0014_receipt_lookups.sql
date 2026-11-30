-- Beleg-Nachschlagetabellen wie CMX One (Altversion 049/050): MWST-Sätze, Zahlungsbedingungen, Zahlungsarten, -gründe
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status',
  'file.tag','project.group'));

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), d.type, d.label, lower(d.label), d.ord
FROM (VALUES
  ('receipt.vatRate', '0 %', 0), ('receipt.vatRate', '2,6 %', 1), ('receipt.vatRate', '3,8 %', 2), ('receipt.vatRate', '8,1 %', 3),
  ('receipt.paymentTerms', 'Bis Ende Monat', 0),
  ('receipt.paymentTerms', '30 % bei Auftragsannahme, 40 % bei Abgabe, 30 % bei Abnahme', 1),
  ('receipt.paymentTerms', '50 % bei Auftragsannahme, 50 % bei Auftragsabgabe', 2)
) AS d(type, label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
