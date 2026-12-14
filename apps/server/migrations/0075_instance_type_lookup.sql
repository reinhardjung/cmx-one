-- Instanztypen als Nachschlagetabelle (Entscheid 14.12.2026): Auswahl WordPress / Astro, in den Nachschlagetabellen änderbar.
-- Die Instanz speichert weiterhin die Bezeichnung (instance.application); Websites verwenden „Astro“.
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','file.documentType','project.group','project.status','project.taskStatus','project.ticketStatus',
  'instance.type'));

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'instance.type', d.label, lower(d.label), d.ord
FROM (VALUES ('WordPress', 0), ('Astro', 1)) AS d(label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

-- bereits verwendete, andere Instanztypen übernehmen, damit sie wählbar bleiben
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'instance.type', x.application, lower(x.application), 10
FROM (SELECT DISTINCT trim(application) AS application FROM instance WHERE trim(application) <> '') x
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
