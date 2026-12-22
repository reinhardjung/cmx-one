-- Eigene Kacheln und Vorlagen für die Displays (Reiny 22.12.2026, Regel 111). Quelle, Messwert, Typ und Zeitraum prüft
-- die Anwendung gegen den Katalog in packages/contracts/src/display-tiles.ts.
CREATE TABLE display_tile (
  id          uuid PRIMARY KEY,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  title       text NOT NULL DEFAULT '' CHECK (length(title) <= 60),
  source      text NOT NULL CHECK (source ~ '^[a-z][a-z0-9-]{0,39}$'),
  metric      text NOT NULL CHECK (metric ~ '^[a-z][a-z0-9-]{0,39}$'),
  type        text NOT NULL CHECK (type ~ '^[a-z][a-z0-9-]{0,39}$'),
  period      text NOT NULL DEFAULT 'last30' CHECK (period IN ('today','last24h','last7','last30','last12m','week','month','year')),
  compare     boolean NOT NULL DEFAULT false,
  better      text NOT NULL DEFAULT 'less' CHECK (better IN ('more','less')),
  warn        double precision,
  crit        double precision,
  target      double precision CHECK (target > 0),
  text        text NOT NULL DEFAULT '' CHECK (length(text) <= 400),
  -- in den Dashboards der Module wählbar (dort gelten die Rechte der angemeldeten Person)
  dashboard   boolean NOT NULL DEFAULT false,
  version     int NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES app_user(id) ON DELETE SET NULL
);
-- Schritt 2 „Welche genau“. Ohne Fremdschlüssel, weil die Datensätze je Quelle verschieden sind (auch Hosts und Monitore
-- fremder Dienste); fehlt einer später, sagt die Kachel es mit der gespeicherten Bezeichnung.
CREATE TABLE display_tile_subject (
  tile_id     uuid NOT NULL REFERENCES display_tile(id) ON DELETE CASCADE,
  position    int NOT NULL,
  subject_id  text NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 200),
  label       text NOT NULL DEFAULT '' CHECK (length(label) <= 300),
  PRIMARY KEY (tile_id, subject_id)
);
CREATE TABLE display_template (
  id          uuid PRIMARY KEY,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  usage       text NOT NULL DEFAULT 'public' CHECK (usage IN ('public','internal')),
  design      text NOT NULL DEFAULT 'dark' CHECK (design IN ('dark','light','color')),
  format      text NOT NULL DEFAULT 'landscape' CHECK (format IN ('landscape','portrait')),
  version     int NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES app_user(id) ON DELETE SET NULL
);
CREATE TABLE display_template_tile (
  template_id uuid NOT NULL REFERENCES display_template(id) ON DELETE CASCADE,
  tile_id     uuid NOT NULL REFERENCES display_tile(id) ON DELETE RESTRICT,
  x           int NOT NULL CHECK (x BETWEEN 0 AND 11),
  y           int NOT NULL CHECK (y BETWEEN 0 AND 11),
  w           int NOT NULL CHECK (w BETWEEN 1 AND 12),
  h           int NOT NULL CHECK (h BETWEEN 1 AND 12),
  PRIMARY KEY (template_id, tile_id)
);
CREATE INDEX display_template_tile_tile_idx ON display_template_tile (tile_id);
-- Vorlagen eines Displays in der Reihenfolge des Wechsels
CREATE TABLE display_device_template (
  device_id   uuid NOT NULL REFERENCES display_device(id) ON DELETE CASCADE,
  position    int NOT NULL,
  template_id uuid NOT NULL REFERENCES display_template(id) ON DELETE RESTRICT,
  seconds     int NOT NULL DEFAULT 20 CHECK (seconds BETWEEN 5 AND 3600),
  PRIMARY KEY (device_id, position)
);
CREATE INDEX display_device_template_template_idx ON display_device_template (template_id);

-- Kameras, die auf öffentlichen Displays gezeigt werden dürfen (z. B. Parkplatz); ohne Zeile nur intern
CREATE TABLE display_public_camera (
  camera      text PRIMARY KEY CHECK (camera ~ '^[A-Za-z0-9_-]{1,64}$'),
  allowed_by  uuid REFERENCES app_user(id) ON DELETE SET NULL,
  allowed_at  timestamptz NOT NULL DEFAULT now()
);

-- Verlauf der Überwachung (bisher kannte CMX nur den aktuellen Stand): alle 10 Minuten ein Wert je Messwert und Datensatz,
-- nach 2 Tagen noch einer je Stunde, nach 62 Tagen gelöscht (apps/server/src/display/history.ts).
CREATE TABLE display_history (
  source      text NOT NULL CHECK (source ~ '^[a-z][a-z0-9-]{0,39}$'),
  metric      text NOT NULL CHECK (metric ~ '^[a-z][a-z0-9-]{0,39}$'),
  subject     text NOT NULL DEFAULT '' CHECK (length(subject) <= 200),
  at          timestamptz NOT NULL,
  value       double precision NOT NULL,
  PRIMARY KEY (source, metric, subject, at)
);
CREATE INDEX display_history_at_idx ON display_history (at);

-- Interne Notizen (Regel 106) auch an Kacheln und Vorlagen
ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN (
  'contact','article','receipt','server','instance','project','task','ticket','knowledge','appointment',
  'inventory','device','handover','agreement','meeting','display','display_tile','display_template'));
CREATE OR REPLACE FUNCTION note_owner_table(owner_type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE owner_type
    WHEN 'contact' THEN 'contact' WHEN 'article' THEN 'article' WHEN 'receipt' THEN 'receipt'
    WHEN 'server' THEN 'server' WHEN 'instance' THEN 'instance' WHEN 'project' THEN 'project'
    WHEN 'task' THEN 'task' WHEN 'ticket' THEN 'ticket' WHEN 'knowledge' THEN 'knowledge_entry'
    WHEN 'appointment' THEN 'appointment' WHEN 'inventory' THEN 'inventory_item' WHEN 'device' THEN 'inventory_device'
    WHEN 'handover' THEN 'inventory_handover' WHEN 'agreement' THEN 'agreement' WHEN 'meeting' THEN 'video_meeting'
    WHEN 'display' THEN 'display_device' WHEN 'display_tile' THEN 'display_tile' WHEN 'display_template' THEN 'display_template' END
$$;
CREATE TRIGGER display_tile_purge_notes BEFORE DELETE ON display_tile FOR EACH ROW EXECUTE FUNCTION purge_notes('display_tile');
CREATE TRIGGER display_template_purge_notes BEFORE DELETE ON display_template FOR EACH ROW EXECUTE FUNCTION purge_notes('display_template');
