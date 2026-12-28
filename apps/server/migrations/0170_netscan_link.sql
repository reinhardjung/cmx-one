-- Netzscan (28.12.2026, Reiny, Regel 150): Kontakt und Artikel wählen, Link schicken, der Kunde startet damit das Skript,
-- das Ergebnis lädt sich selbst hoch. Den Status und alles unter «vom Server» setzt nur CMX One.
CREATE TABLE net_scan_request (
  id uuid PRIMARY KEY,
  contact_id uuid REFERENCES contact (id) ON DELETE SET NULL,
  -- «Wird verrechnet mit»; leer = keine Rechnung
  article_id uuid REFERENCES article (id) ON DELETE SET NULL,
  variant_id uuid REFERENCES article_variant (id) ON DELETE SET NULL,
  auto_invoice boolean NOT NULL DEFAULT false,
  responsible_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  -- vom Server
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'running', 'done', 'failed', 'expired')),
  -- geheimer Teil der Adresse /netscan/<link_token>; gilt bis zum Start des Skripts, höchstens bis link_expires_at
  link_token uuid NOT NULL UNIQUE,
  link_expires_at timestamptz,
  started_at timestamptz,
  -- Schlüssel zum Hochladen, nur als Prüfsumme; entsteht beim Start des Skripts und gilt bis upload_expires_at
  upload_key_hash bytea,
  upload_expires_at timestamptz,
  received_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  finished_at timestamptz,
  data_file_id uuid REFERENCES file (id) ON DELETE SET NULL,
  scan_id uuid REFERENCES net_scan (id) ON DELETE SET NULL,
  -- Ergebnis für den Kunden unter /netscan/ergebnis/<result_token>; wird nie verlängert oder neu vergeben
  result_token uuid UNIQUE,
  result_expires_at timestamptz,
  receipt_id uuid REFERENCES receipt (id) ON DELETE SET NULL,
  -- automatischer Versand der Rechnung: läuft, angenommen oder gescheitert (dann später von Hand möglich)
  invoice_delivery text CHECK (invoice_delivery IN ('pending', 'sent', 'failed')),
  ticket_id uuid REFERENCES ticket (id) ON DELETE SET NULL,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user (id), updated_by uuid REFERENCES app_user (id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE INDEX net_scan_request_contact_idx ON net_scan_request (contact_id);
CREATE INDEX net_scan_request_open_idx ON net_scan_request (state) WHERE state IN ('new', 'running');

-- Kachel «Verlauf»: Versand, Scan, Aufrufe des Ergebnisses, Fehler. Bewusst ohne IP-Adresse.
CREATE TABLE net_scan_event (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES net_scan_request (id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  text text NOT NULL,
  link text NOT NULL DEFAULT ''
);
CREATE INDEX net_scan_event_request_idx ON net_scan_event (request_id, at DESC);

-- Kachel «Interne Notizen» (Regel 106)
ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN (
  'contact','article','receipt','server','instance','project','task','ticket','knowledge','appointment',
  'inventory','device','handover','agreement','meeting','display','display_tile','display_template','budget','netscan'));
CREATE OR REPLACE FUNCTION note_owner_table(owner_type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE owner_type
    WHEN 'contact' THEN 'contact' WHEN 'article' THEN 'article' WHEN 'receipt' THEN 'receipt'
    WHEN 'server' THEN 'server' WHEN 'instance' THEN 'instance' WHEN 'project' THEN 'project'
    WHEN 'task' THEN 'task' WHEN 'ticket' THEN 'ticket' WHEN 'knowledge' THEN 'knowledge_entry'
    WHEN 'appointment' THEN 'appointment' WHEN 'inventory' THEN 'inventory_item' WHEN 'device' THEN 'inventory_device'
    WHEN 'handover' THEN 'inventory_handover' WHEN 'agreement' THEN 'agreement' WHEN 'meeting' THEN 'video_meeting'
    WHEN 'display' THEN 'display_device' WHEN 'display_tile' THEN 'display_tile' WHEN 'display_template' THEN 'display_template'
    WHEN 'budget' THEN 'budget_item' WHEN 'netscan' THEN 'net_scan_request' END
$$;
CREATE TRIGGER net_scan_request_purge_notes BEFORE DELETE ON net_scan_request FOR EACH ROW EXECUTE FUNCTION purge_notes('netscan');
