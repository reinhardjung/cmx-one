-- Kopia-Sicherung wie Altversion (Portal-Katalog 003_backup_control): Einstellungen (S3-Secret und Repository-Passwort
-- mit dem Instanzschlüssel verschlüsselt), Aufträge für den Sicherungsdienst (höchstens einer aktiv), Snapshot-Katalog
-- und Lebenszeichen des Dienstes. Relationale Spalten, kein JSON.
CREATE TABLE backup_settings (
  id               int PRIMARY KEY CHECK (id = 1),
  endpoint         text NOT NULL DEFAULT '',
  region           text NOT NULL DEFAULT '',
  bucket           text NOT NULL DEFAULT '',
  prefix           text NOT NULL DEFAULT '',
  access_key_id    text NOT NULL DEFAULT '',
  secret_key       bytea,
  repo_password    bytea,
  schedule_enabled boolean NOT NULL DEFAULT false,
  schedule_time    text NOT NULL DEFAULT '02:30' CHECK (schedule_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  retention        text NOT NULL DEFAULT 'keep_all' CHECK (retention IN ('keep_all','standard')),
  connected        boolean NOT NULL DEFAULT false,
  version          int NOT NULL DEFAULT 0,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES app_user(id)
);
INSERT INTO backup_settings (id) VALUES (1);

CREATE TABLE backup_job (
  id           uuid PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('connect','backup','verify')),
  state        text NOT NULL CHECK (state IN ('queued','running','succeeded','failed')),
  scheduled    boolean NOT NULL DEFAULT false,
  requested_by uuid REFERENCES app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  lease_until  timestamptz,
  message      text,
  error        text
);
-- höchstens ein eingeplanter bzw. laufender Auftrag
CREATE UNIQUE INDEX backup_job_one_active ON backup_job ((true)) WHERE state IN ('queued','running');
CREATE INDEX backup_job_created_idx ON backup_job (created_at DESC);

CREATE TABLE backup_snapshot (
  id         text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 100),
  job_id     uuid REFERENCES backup_job(id) ON DELETE SET NULL,
  source     text NOT NULL CHECK (source IN ('database','storage','pocket-id','rustdesk')),
  created_at timestamptz NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0,
  files      int NOT NULL DEFAULT 0
);
CREATE INDEX backup_snapshot_created_idx ON backup_snapshot (created_at DESC);

CREATE TABLE backup_worker (
  id            int PRIMARY KEY CHECK (id = 1),
  seen_at       timestamptz NOT NULL,
  kopia_version text NOT NULL DEFAULT ''
);
