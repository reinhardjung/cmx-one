-- G01: einzelne Dateien aus einer Sicherung – Ordner auflisten und Datei bereitstellen über Aufträge an den
-- Sicherungsdienst. Der Browser nennt nie Pfade oder Objekt-IDs: er wählt Einträge aus einer früheren Auflistung.
CREATE TABLE backup_request (
  id           uuid PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('browse','extract')),
  state        text NOT NULL CHECK (state IN ('queued','running','succeeded','failed')),
  snapshot_id  text NOT NULL REFERENCES backup_snapshot(id) ON DELETE CASCADE,
  -- Auflistung, aus der der Eintrag gewählt wurde (NULL = Wurzel des Snapshots)
  parent_id    uuid REFERENCES backup_request(id) ON DELETE CASCADE,
  entry_name   text CHECK (entry_name IS NULL OR length(entry_name) BETWEEN 1 AND 255),
  -- vom Dienst bzw. Server aus der Auflistung übernommen, nie vom Browser
  object_id    text CHECK (object_id IS NULL OR object_id ~ '^[A-Za-z0-9]{1,128}$'),
  path         text[] NOT NULL DEFAULT '{}',
  requested_by uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  lease_until  timestamptz,
  error        text,
  content      bytea,
  size_bytes   bigint
);
CREATE INDEX backup_request_queue_idx ON backup_request (created_at) WHERE state = 'queued';

CREATE TABLE backup_request_entry (
  request_id  uuid NOT NULL REFERENCES backup_request(id) ON DELETE CASCADE,
  position    int NOT NULL,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  kind        text NOT NULL CHECK (kind IN ('dir','file')),
  size_bytes  bigint NOT NULL DEFAULT 0,
  modified_at timestamptz,
  object_id   text NOT NULL CHECK (object_id ~ '^[A-Za-z0-9]{1,128}$'),
  PRIMARY KEY (request_id, position)
);
