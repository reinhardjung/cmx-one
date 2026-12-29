-- WebScan auf Kunden ausgerichtet (29.12.2026, Reiny, Regeln 123 und 169): Gescannt wird immer über einen eigens verbundenen
-- Scanner, nie über CMX One selbst und nie über irgendeinen anderen verwalteten Server. Es gibt höchstens einen.
ALTER TABLE server ADD COLUMN is_scanner boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX server_scanner_idx ON server (is_scanner) WHERE is_scanner;
-- bisheriger Scanner: der zuletzt über „Neuer Scanner“ eingebundene, sonst der zuletzt für einen Scan gewählte
UPDATE server SET is_scanner = true WHERE id = (
  SELECT x.id FROM (
    SELECT s.id, 1 AS rang, a.at FROM audit_log a JOIN server s ON s.id::text = a.entity_id
     WHERE a.entity = 'server' AND a.summary LIKE 'Als Scanner eingebunden%' AND s.deleted_at IS NULL AND NOT s.archived AND NOT s.external
    UNION ALL
    SELECT s.id, 2, w.started_at FROM web_scan w JOIN server s ON s.id = w.server_id
     WHERE s.deleted_at IS NULL AND NOT s.archived AND NOT s.external AND s.access_verified_at IS NOT NULL
  ) x ORDER BY x.rang, x.at DESC LIMIT 1);

-- Öffentliche IP, von der aus der Kunde den Link für die Unterschrift zuletzt geöffnet hat: nur als Vorschlag für den
-- nächsten Scan. Sie wird nach 7 Tagen gelöscht und erweitert das Einverständnis nie.
ALTER TABLE scan_consent ADD COLUMN seen_ip text, ADD COLUMN seen_at timestamptz;
-- zu welchem WebScan das Einverständnis angefragt wurde (für dessen Verlauf)
ALTER TABLE scan_consent ADD COLUMN web_scan_id uuid REFERENCES web_scan (id) ON DELETE SET NULL;

-- Jeder WebScan ist ein eigener Eintrag wie ein Netzscan (Regel 169): anlegen, prüfen, unterschreiben lassen, scannen.
-- Höchstens drei laufen gleichzeitig, dieselbe Adresse nie doppelt; weitere warten (waiting) und starten von selbst.
DROP INDEX web_scan_running_idx;
ALTER TABLE web_scan DROP CONSTRAINT web_scan_state_check;
UPDATE web_scan SET state = 'done' WHERE state = 'succeeded';
ALTER TABLE web_scan
  ADD CONSTRAINT web_scan_state_check CHECK (state IN ('new', 'waiting', 'running', 'done', 'failed')),
  ALTER COLUMN state SET DEFAULT 'new',
  ALTER COLUMN name SET DEFAULT '',
  ALTER COLUMN scanner SET DEFAULT '',
  ALTER COLUMN started_at DROP NOT NULL,
  ALTER COLUMN started_at DROP DEFAULT,
  -- Eingabe, mit Komma getrennt
  ALTER COLUMN targets DROP DEFAULT, ALTER COLUMN targets TYPE text USING array_to_string(targets, ', '), ALTER COLUMN targets SET DEFAULT '',
  ALTER COLUMN domains DROP DEFAULT, ALTER COLUMN domains TYPE text USING array_to_string(domains, ', '), ALTER COLUMN domains SET DEFAULT '',
  ADD COLUMN responsible_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  -- vom Server: wann die Adressen geprüft wurden (leer = noch nicht) und welche es sind; wem sie gehören, steht in web_scan_address
  ADD COLUMN checked_at timestamptz,
  ADD COLUMN ips text[] NOT NULL DEFAULT '{}',
  ADD COLUMN queued_at timestamptz,
  ADD COLUMN version int NOT NULL DEFAULT 1,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN created_by uuid REFERENCES app_user (id),
  ADD COLUMN updated_by uuid REFERENCES app_user (id),
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN archived boolean NOT NULL DEFAULT false;
UPDATE web_scan SET created_at = started_at, updated_at = coalesce(finished_at, started_at), created_by = actor_id, updated_by = actor_id, responsible_user_id = actor_id;
-- Ergebnis der Adressprüfung: Reverse-DNS und Halter laut Register
CREATE TABLE web_scan_address (
  scan_id uuid NOT NULL REFERENCES web_scan (id) ON DELETE CASCADE,
  position smallint NOT NULL,
  ip text NOT NULL,
  hostname text NOT NULL DEFAULT '',
  owner text NOT NULL DEFAULT '',
  country text NOT NULL DEFAULT '',
  PRIMARY KEY (scan_id, position)
);
CREATE INDEX web_scan_queue_idx ON web_scan (queued_at) WHERE state IN ('waiting', 'running');

-- Bisherige Einverständnisse: zum ersten Scan damit, sonst (angefragt oder unterschrieben, noch nicht gescannt) ein neuer Eintrag
UPDATE scan_consent k SET web_scan_id = (SELECT w.id FROM web_scan w WHERE w.consent_id = k.id ORDER BY w.started_at LIMIT 1) WHERE k.kind = 'web';
CREATE TEMP TABLE open_consent ON COMMIT DROP AS
  SELECT k.id, gen_random_uuid() AS scan FROM scan_consent k JOIN contact c ON c.id = k.contact_id AND c.deleted_at IS NULL
   WHERE k.kind = 'web' AND k.web_scan_id IS NULL AND k.revoked_at IS NULL
     AND CASE WHEN k.signed_at IS NULL THEN k.token_expires_at > now() ELSE k.scope = 'always' OR k.signed_at > now() - interval '30 days' END;
INSERT INTO web_scan (id, contact_id, target_server_id, targets, domains, ips, checked_at, responsible_user_id, created_at, updated_at, created_by, updated_by)
  SELECT o.scan, k.contact_id, k.target_server_id, array_to_string(k.targets, ', '), array_to_string(k.domains, ', '), k.ips,
         k.created_at,
         k.created_by, k.created_at, k.created_at, k.created_by, k.created_by
    FROM open_consent o JOIN scan_consent k ON k.id = o.id;
INSERT INTO web_scan_address (scan_id, position, ip) SELECT w.id, x.n, x.ip FROM open_consent o JOIN web_scan w ON w.id = o.scan, unnest(w.ips) WITH ORDINALITY x (ip, n);
UPDATE scan_consent k SET web_scan_id = o.scan FROM open_consent o WHERE o.id = k.id;

-- Kachel «Interne Notizen» (Regel 106)
ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN (
  'contact','article','receipt','server','instance','project','task','ticket','knowledge','appointment',
  'inventory','device','handover','agreement','meeting','display','display_tile','display_template','budget','netscan','sitescan','webscan'));
CREATE OR REPLACE FUNCTION note_owner_table(owner_type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE owner_type
    WHEN 'contact' THEN 'contact' WHEN 'article' THEN 'article' WHEN 'receipt' THEN 'receipt'
    WHEN 'server' THEN 'server' WHEN 'instance' THEN 'instance' WHEN 'project' THEN 'project'
    WHEN 'task' THEN 'task' WHEN 'ticket' THEN 'ticket' WHEN 'knowledge' THEN 'knowledge_entry'
    WHEN 'appointment' THEN 'appointment' WHEN 'inventory' THEN 'inventory_item' WHEN 'device' THEN 'inventory_device'
    WHEN 'handover' THEN 'inventory_handover' WHEN 'agreement' THEN 'agreement' WHEN 'meeting' THEN 'video_meeting'
    WHEN 'display' THEN 'display_device' WHEN 'display_tile' THEN 'display_tile' WHEN 'display_template' THEN 'display_template'
    WHEN 'budget' THEN 'budget_item' WHEN 'netscan' THEN 'net_scan_request' WHEN 'sitescan' THEN 'site_scan' WHEN 'webscan' THEN 'web_scan' END
$$;
CREATE TRIGGER web_scan_purge_notes BEFORE DELETE ON web_scan FOR EACH ROW EXECUTE FUNCTION purge_notes('webscan');
