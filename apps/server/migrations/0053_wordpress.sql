-- 7.3 WordPress wie Altversion (CMX Server + Termix-Plugin, WP-CLI): CMX-Zugang je Server (eigener CMX-Schlüssel in
-- Termix, Host-Schlüssel per SHA-256 gemerkt), Messwerte je Instanz, freigegebene Aufträge mit Sicherung davor.
ALTER TABLE server
  ADD COLUMN access_fingerprint text CHECK (access_fingerprint IS NULL OR access_fingerprint ~ '^SHA256:[A-Za-z0-9+/]{43}$'),
  ADD COLUMN access_verified_at timestamptz;

CREATE TABLE wp_status (
  instance_id     uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  checked_at      timestamptz NOT NULL,
  wp_version      text NOT NULL,
  wp_update       text,
  php_version     text NOT NULL DEFAULT '',
  db_version      text NOT NULL DEFAULT '',
  php_errors_24h  int NOT NULL DEFAULT 0,
  php_fatal_24h   int NOT NULL DEFAULT 0,
  ssl_valid_until date,
  http_status     int,
  response_ms     int,
  debug_display   boolean NOT NULL DEFAULT false,
  auto_updates    boolean NOT NULL DEFAULT false,
  admin_users     int NOT NULL DEFAULT 0,
  disk_bytes      bigint,
  -- letzter Abfragefehler; Messwerte bleiben vom letzten Erfolg
  error           text,
  error_at        timestamptz
);

-- Instanzen ohne bisherigen Erfolg: nur Fehler
CREATE TABLE wp_status_error (
  instance_id uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  error       text NOT NULL,
  error_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wp_component (
  instance_id    uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('plugin','theme')),
  slug           text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  name           text NOT NULL,
  version        text NOT NULL DEFAULT '',
  active         boolean NOT NULL,
  update_version text,
  PRIMARY KEY (instance_id, kind, slug)
);

CREATE TABLE wp_php_error (
  id          bigserial PRIMARY KEY,
  instance_id uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  at          timestamptz NOT NULL,
  level       text NOT NULL CHECK (level IN ('fatal','error','warning','notice','deprecated')),
  message     text NOT NULL,
  source      text NOT NULL DEFAULT ''
);
CREATE INDEX wp_php_error_instance ON wp_php_error (instance_id, at DESC);

CREATE TABLE wp_backup (
  instance_id uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  stamp       text NOT NULL CHECK (stamp ~ '^[0-9]{8}T[0-9]{6}Z$'),
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (instance_id, stamp)
);

CREATE TABLE wp_job (
  id           uuid PRIMARY KEY,
  instance_id  uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  action       text NOT NULL CHECK (action IN ('status','backup','restore','core.update','updates','checksums',
                 'plugin.install','plugin.activate','plugin.deactivate','plugin.update','theme.install','theme.activate','theme.update')),
  -- Parameter als feste Felder (keine JSON-Spalte)
  slug         text CHECK (slug IS NULL OR slug ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  slugs        text,
  stamp        text CHECK (stamp IS NULL OR stamp ~ '^[0-9]{8}T[0-9]{6}Z$'),
  scope        text CHECK (scope IS NULL OR scope IN ('all','files','database')),
  state        text NOT NULL CHECK (state IN ('queued','running','succeeded','failed','unknown_result','cancelled')),
  intent_hash  bytea,
  request_key  text,
  actor_id     uuid REFERENCES app_user(id) ON DELETE SET NULL,
  exit_code    int,
  backup_stamp text,
  output       text NOT NULL DEFAULT '',
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  lease_until  timestamptz
);
CREATE UNIQUE INDEX wp_job_request ON wp_job (actor_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX wp_job_queue ON wp_job (state, created_at) WHERE state IN ('queued','running');
CREATE INDEX wp_job_instance ON wp_job (instance_id, created_at DESC);
-- höchstens ein ändernder Auftrag je Instanz gleichzeitig
CREATE UNIQUE INDEX wp_job_one_active ON wp_job (instance_id) WHERE state IN ('queued','running') AND action <> 'status';
