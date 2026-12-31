-- Websites mitsichern (31.12.2026, Reiny, Regel 186): Das Kopia von CMX One nimmt auch die Tagessicherungen der Websites in
-- denselben Bucket auf, im Ordner sites/. CMX holt sie vom Website-Server ab; dort liegen nie Zugangsdaten des Speichers.
ALTER TABLE backup_snapshot DROP CONSTRAINT backup_snapshot_source_check;
ALTER TABLE backup_snapshot ADD CONSTRAINT backup_snapshot_source_check CHECK (source IN ('database','storage','pocket-id','rustdesk','services','website'));
ALTER TABLE backup_snapshot ADD COLUMN site_domain text CHECK (site_domain ~ '^[a-z0-9.-]+\.[a-z]{2,63}$' AND length(site_domain) <= 253);
ALTER TABLE backup_snapshot ADD COLUMN site_type text CHECK (site_type IN ('wordpress','astro'));
-- letzte Probe: aus dem Speicher zurückgeholt und geprüft
ALTER TABLE backup_snapshot ADD COLUMN probed_at timestamptz;
ALTER TABLE backup_snapshot ADD CONSTRAINT backup_snapshot_site_check CHECK ((source = 'website') = (site_domain IS NOT NULL AND site_type IS NOT NULL));
CREATE INDEX backup_snapshot_site_idx ON backup_snapshot (site_domain, created_at DESC) WHERE source = 'website';

-- Ablage der Websites im Speicher: wann zuletzt aufgeräumt und die Löschsperre verlängert, letzter Fehler
CREATE TABLE site_store (
  id            int PRIMARY KEY CHECK (id = 1),
  maintained_at timestamptz,
  tried_at      timestamptz,
  error         text CHECK (length(error) <= 1000)
);
INSERT INTO site_store (id) VALUES (1);

-- Stand je Website: welche Tagessicherung zuletzt geholt wurde und welche im Speicher liegt (stamp = UTC, Name auf dem Server)
CREATE TABLE site_copy (
  domain      text PRIMARY KEY CHECK (domain ~ '^[a-z0-9.-]+\.[a-z]{2,63}$' AND length(domain) <= 253),
  type        text NOT NULL CHECK (type IN ('wordpress','astro')),
  server_id   uuid REFERENCES server(id) ON DELETE SET NULL,
  stamp       timestamptz NOT NULL,
  state       text NOT NULL CHECK (state IN ('fetching','received','saved','failed')),
  error       text CHECK (length(error) <= 1000),
  tries       int NOT NULL DEFAULT 0,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  saved_stamp timestamptz,
  saved_at    timestamptz
);

-- Website auf einen früheren Stand zurücksetzen: packt der Sicherungsdienst, spielt der Website-Server ein
CREATE TABLE site_restore (
  id           uuid PRIMARY KEY,
  snapshot_id  text NOT NULL REFERENCES backup_snapshot(id) ON DELETE CASCADE,
  instance_id  uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  state        text NOT NULL CHECK (state IN ('queued','packing','packed','running','succeeded','failed')),
  error        text CHECK (length(error) <= 1000),
  sha256       text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes        bigint,
  requested_by uuid REFERENCES app_user(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE UNIQUE INDEX site_restore_one_active ON site_restore (instance_id) WHERE state IN ('queued','packing','packed','running');

ALTER TABLE hosting_run DROP CONSTRAINT IF EXISTS hosting_run_kind_check;
ALTER TABLE hosting_run ADD CONSTRAINT hosting_run_kind_check CHECK (kind IN ('bootstrap','create','deploy','promote','rollback','backup','remove','agents','export','restore'));
