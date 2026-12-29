-- SiteScan (28.12.2026, Reiny, Regel 160): Kontakt und Webadresse wählen, Website messen, Punkte der vier Fragen bestätigen,
-- Bericht senden und verrechnen. Alles unter «vom Server» setzt nur CMX One. Texte der fremden Website werden nicht gespeichert,
-- nur die kurze Stelle, die einen Vorschlag belegt.
CREATE TABLE site_scan (
  id uuid PRIMARY KEY,
  contact_id uuid REFERENCES contact (id) ON DELETE SET NULL,
  -- ohne https://, klein geschrieben, z. B. muster.ch
  address text NOT NULL,
  -- «Wird verrechnet mit»; leer = keine Rechnung
  article_id uuid REFERENCES article (id) ON DELETE SET NULL,
  variant_id uuid REFERENCES article_variant (id) ON DELETE SET NULL,
  responsible_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  -- vom Server
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'running', 'review', 'done', 'failed')),
  step text NOT NULL DEFAULT '',
  error text NOT NULL DEFAULT '',
  started_at timestamptz,
  scanned_at timestamptz,
  finished_at timestamptz,
  -- Messung: Adresse nach Weiterleitungen, erkannte Besucherzähler
  url text NOT NULL DEFAULT '',
  trackers text[] NOT NULL DEFAULT '{}',
  -- Vorschläge der lokalen KI waren möglich
  ai boolean NOT NULL DEFAULT false,
  -- bestätigte Punkte, 0 bis 8; leer = noch nicht bestätigt
  score smallint CHECK (score BETWEEN 0 AND 8),
  report_file_id uuid REFERENCES file (id) ON DELETE SET NULL,
  -- Bericht für den Kunden unter /netscan/ergebnis/<result_token>; 14 Tage, wird nie verlängert oder neu vergeben
  result_token uuid UNIQUE,
  result_expires_at timestamptz,
  receipt_id uuid REFERENCES receipt (id) ON DELETE SET NULL,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user (id), updated_by uuid REFERENCES app_user (id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE INDEX site_scan_contact_idx ON site_scan (contact_id);
-- höchstens ein Scan gleichzeitig
CREATE UNIQUE INDEX site_scan_running_idx ON site_scan ((true)) WHERE state = 'running';

-- Werte wie bei Google PageSpeed Insights, je einmal für Handy und Computer; leer = nicht messbar
CREATE TABLE site_scan_measure (
  scan_id uuid NOT NULL REFERENCES site_scan (id) ON DELETE CASCADE,
  device text NOT NULL CHECK (device IN ('phone', 'desktop')),
  performance smallint CHECK (performance BETWEEN 0 AND 100),
  accessibility smallint CHECK (accessibility BETWEEN 0 AND 100),
  best_practices smallint CHECK (best_practices BETWEEN 0 AND 100),
  seo smallint CHECK (seo BETWEEN 0 AND 100),
  -- Millisekunden, cls (Verrutschen) ohne Einheit
  fcp int CHECK (fcp >= 0),
  lcp int CHECK (lcp >= 0),
  tbt int CHECK (tbt >= 0),
  cls numeric(6,3) CHECK (cls >= 0),
  si int CHECK (si >= 0),
  PRIMARY KEY (scan_id, device)
);

-- Die acht Punkte: Vorschlag (leer = nicht sicher), Textstelle dazu und Bestätigung
CREATE TABLE site_scan_point (
  scan_id uuid NOT NULL REFERENCES site_scan (id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key IN ('what', 'who', 'order', 'price', 'gift', 'giftShown', 'offer', 'nextShown')),
  suggested boolean,
  quote text NOT NULL DEFAULT '',
  answer boolean,
  PRIMARY KEY (scan_id, key)
);

CREATE TABLE site_scan_finding (
  scan_id uuid NOT NULL REFERENCES site_scan (id) ON DELETE CASCADE,
  position smallint NOT NULL,
  area text NOT NULL CHECK (area IN ('seo', 'hint')),
  -- leer = nur Hinweis
  ok boolean,
  title text NOT NULL,
  detail text NOT NULL DEFAULT '',
  PRIMARY KEY (scan_id, position)
);

-- Die wichtigsten Verbesserungen im Bericht, bestätigt
CREATE TABLE site_scan_improvement (
  scan_id uuid NOT NULL REFERENCES site_scan (id) ON DELETE CASCADE,
  position smallint NOT NULL,
  text text NOT NULL,
  PRIMARY KEY (scan_id, position)
);

-- Kachel «Verlauf»: Scan, Bericht, Versand, Aufrufe, Rechnung. Bewusst ohne IP-Adresse.
CREATE TABLE site_scan_event (
  id uuid PRIMARY KEY,
  scan_id uuid NOT NULL REFERENCES site_scan (id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  text text NOT NULL
);
CREATE INDEX site_scan_event_scan_idx ON site_scan_event (scan_id, at DESC);

-- Kachel «Interne Notizen» (Regel 106)
ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN (
  'contact','article','receipt','server','instance','project','task','ticket','knowledge','appointment',
  'inventory','device','handover','agreement','meeting','display','display_tile','display_template','budget','netscan','sitescan'));
CREATE OR REPLACE FUNCTION note_owner_table(owner_type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE owner_type
    WHEN 'contact' THEN 'contact' WHEN 'article' THEN 'article' WHEN 'receipt' THEN 'receipt'
    WHEN 'server' THEN 'server' WHEN 'instance' THEN 'instance' WHEN 'project' THEN 'project'
    WHEN 'task' THEN 'task' WHEN 'ticket' THEN 'ticket' WHEN 'knowledge' THEN 'knowledge_entry'
    WHEN 'appointment' THEN 'appointment' WHEN 'inventory' THEN 'inventory_item' WHEN 'device' THEN 'inventory_device'
    WHEN 'handover' THEN 'inventory_handover' WHEN 'agreement' THEN 'agreement' WHEN 'meeting' THEN 'video_meeting'
    WHEN 'display' THEN 'display_device' WHEN 'display_tile' THEN 'display_tile' WHEN 'display_template' THEN 'display_template'
    WHEN 'budget' THEN 'budget_item' WHEN 'netscan' THEN 'net_scan_request' WHEN 'sitescan' THEN 'site_scan' END
$$;
CREATE TRIGGER site_scan_purge_notes BEFORE DELETE ON site_scan FOR EACH ROW EXECUTE FUNCTION purge_notes('sitescan');
