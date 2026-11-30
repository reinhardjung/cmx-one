-- Altversion: Belegherkunft (Eigen-/Fremdbeleg) und Originalbeleg des Fremdbelegs
ALTER TABLE receipt ADD COLUMN origin text NOT NULL DEFAULT 'created' CHECK (origin IN ('created','received'));
UPDATE receipt SET origin = 'received' WHERE area = 'purchase';
ALTER TABLE receipt ADD COLUMN original_file_id uuid REFERENCES file(id);
ALTER TABLE receipt ADD CONSTRAINT receipt_original_only_received CHECK (original_file_id IS NULL OR origin = 'received');
