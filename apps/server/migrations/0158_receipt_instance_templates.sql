-- Belegpositionen (Reiny 27.12.2026, Regel 137): Instanz als Position wie Server; Vorlagen für Texte und Abschnitte
-- in den Nachschlagetabellen (Beschreibung = zusätzliche Notiz). Der Beleg übernimmt eine Kopie, kein Verweis.
ALTER TABLE receipt_position ADD COLUMN instance_id uuid REFERENCES instance(id);
ALTER TABLE receipt_position DROP CONSTRAINT receipt_position_kind_check;
ALTER TABLE receipt_position ADD CONSTRAINT receipt_position_kind_check CHECK (kind IN ('section','article','server','instance','text'));
ALTER TABLE receipt_position DROP CONSTRAINT receipt_position_check;
ALTER TABLE receipt_position ADD CONSTRAINT receipt_position_title_check CHECK (kind NOT IN ('server','instance') OR title IS NULL);
ALTER TABLE receipt_position DROP CONSTRAINT receipt_position_check1;
ALTER TABLE receipt_position ADD CONSTRAINT receipt_position_vat_check CHECK (kind IN ('article','server','instance') OR vat_percent IS NULL);

ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color','article.shipping',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason','receipt.section','receipt.text',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','file.documentType','project.group','project.status','project.taskStatus','project.ticketStatus',
  'instance.type','server.provider','server.os','time.hourlyRate','ticket.group','ticket.slaLevel','ticket.knowledgeCategory'));

-- Server und Instanzen werden als „Stück“ verkauft: Einheit sicherstellen, falls sie entfernt wurde
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'article.unit', 'Stück', 'stück', (SELECT coalesce(max(sort_order) + 1, 0) FROM lookup_value WHERE type = 'article.unit')
WHERE NOT EXISTS (SELECT 1 FROM lookup_value WHERE type = 'article.unit' AND normalized IN ('stück','stk','stk.'));

-- Beschreibungen gibt es bei denselben Arten wie im Programm (LOOKUP_DESCRIBED); bisher liess die Datenbank nur das Level zu
ALTER TABLE lookup_value DROP CONSTRAINT lookup_value_check;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_value_description_check
  CHECK (length(description) <= 4000 AND (type IN ('contact.level','time.hourlyRate','receipt.section','receipt.text') OR description = ''));
