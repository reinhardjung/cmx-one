-- 6.4 DMS/OCR wie Altversion CMX Files (Documents, Processing, TextExtractor):
-- Dokumentangaben je Datei und erkannter Text für die Volltextsuche. Der Text gilt immer für genau eine
-- Inhaltsversion (file.revision); eine neue Version stellt die Datei erneut in die Warteschlange.
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','file.documentType','project.group','project.status','project.taskStatus','project.ticketStatus'));

ALTER TABLE file
  ADD COLUMN document_type_id uuid REFERENCES lookup_value(id),
  ADD COLUMN correspondent text NOT NULL DEFAULT '' CHECK (length(correspondent) <= 255),
  ADD COLUMN document_date date,
  ADD COLUMN description text NOT NULL DEFAULT '' CHECK (length(description) <= 10000);

CREATE TABLE file_text (
  file_id     uuid PRIMARY KEY REFERENCES file(id) ON DELETE CASCADE,
  revision    int NOT NULL,
  status      text NOT NULL CHECK (status IN ('queued','running','done','not_needed','failed','unsupported')),
  force_ocr   boolean NOT NULL DEFAULT false,
  content     text NOT NULL DEFAULT '' CHECK (octet_length(content) <= 8388608),
  attempts    int NOT NULL DEFAULT 0,
  error       text,
  lease_until timestamptz,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX file_text_queue_idx ON file_text (updated_at) WHERE status IN ('queued','running');

-- Bestehende Dateien einmalig einplanen (die Verarbeitung prüft das Format selbst)
INSERT INTO file_text (file_id, revision, status) SELECT id, revision, 'queued' FROM file WHERE deleted_at IS NULL;
