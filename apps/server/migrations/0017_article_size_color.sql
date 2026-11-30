-- Artikelgrössen und -farben als Nachschlagetabellen wie CMX One (Altversion 035/036)
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status',
  'file.tag','project.group'));

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), d.type, d.label, lower(d.label), d.ord
FROM (VALUES
  ('article.size', '1TB', 0), ('article.size', '512GB', 1), ('article.size', '8GB', 2), ('article.size', '16GB', 3),
  ('article.size', '100GB', 4), ('article.size', '300GB', 5),
  ('article.color', 'schwarz', 0), ('article.color', 'weiss', 1), ('article.color', 'silber', 2), ('article.color', 'rot', 3),
  ('article.color', 'grün', 4), ('article.color', 'blau', 5)
) AS d(type, label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
