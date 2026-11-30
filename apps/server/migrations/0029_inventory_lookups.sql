-- Altversion Inventar: Unterkategorien gehören zu einer Kategorie; Tags als Nachschlagetabelle (Vorschläge)
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','project.group'));
ALTER TABLE lookup_value ADD COLUMN parent_id uuid REFERENCES lookup_value(id) ON DELETE SET NULL;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_parent_only_subcategory CHECK (parent_id IS NULL OR type = 'inventory.subcategory');
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'inventory.tag', d.label, lower(d.label), d.ord
FROM (VALUES ('Produktion', 0), ('Test', 1), ('Kritisch', 2)) AS d(label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
