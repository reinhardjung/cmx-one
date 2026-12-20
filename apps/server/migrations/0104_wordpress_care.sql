-- WordPress-Wartung (Reiny 20.12.2026, Ersatz für WP Remote): Zustand je WordPress-Instanz über /srv/cmx/bin/cmx-wp,
-- Sicherheitslücken aus WPVulnerability (Hinweise je installierter Komponente, Befund → System-Ticket),
-- sichere Updates mit Sicherung und automatischem Zurücksetzen, Bildvergleich, Malware-Prüfung, Domain-Ablauf, Monatsbericht.
CREATE TABLE wp_site (
  instance_id        uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  checked_at         timestamptz,
  error              text,
  error_at           timestamptz,
  core               text NOT NULL DEFAULT '',
  core_update        text,
  php                text NOT NULL DEFAULT '',
  db                 text NOT NULL DEFAULT '',
  admins             integer NOT NULL DEFAULT 0,
  debug_display      boolean NOT NULL DEFAULT false,
  oidc               boolean NOT NULL DEFAULT false,
  disk_bytes         bigint,
  health_home        integer,
  health_login       integer,
  health_ms          integer,
  health_error_page  boolean,
  health_php         boolean,
  fatal_24h          integer NOT NULL DEFAULT 0,
  errors_24h         integer NOT NULL DEFAULT 0,
  -- tägliche Sicherungen auf dem Hosting-Server (cmx-backup --all)
  backup_count       integer,
  backup_latest      timestamptz,
  -- Monatsbericht an diese Adresse (leer = nur in den Dateien)
  report_email       text NOT NULL DEFAULT '' CHECK (length(report_email) <= 254),
  status_due_at      timestamptz,
  scan_due_at        timestamptz
);

CREATE TABLE wp_component (
  instance_id     uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('plugin','theme')),
  slug            text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  name            text NOT NULL DEFAULT '',
  version         text NOT NULL DEFAULT '',
  active          boolean NOT NULL DEFAULT false,
  update_version  text,
  PRIMARY KEY (instance_id, kind, slug)
);

CREATE TABLE wp_php_error (
  instance_id  uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  position     integer NOT NULL,
  level        text NOT NULL CHECK (level IN ('fatal','error','warning','notice','deprecated')),
  message      text NOT NULL,
  PRIMARY KEY (instance_id, position)
);

-- Hinweise aus WPVulnerability je Komponente (Plugin/Theme: slug; Core: slug = Version); höchstens alle 12 Stunden neu
CREATE TABLE wp_advisory_source (
  kind        text NOT NULL CHECK (kind IN ('core','plugin','theme')),
  slug        text NOT NULL,
  fetched_at  timestamptz NOT NULL,
  error       text,
  PRIMARY KEY (kind, slug)
);
CREATE TABLE wp_advisory (
  kind         text NOT NULL,
  slug         text NOT NULL,
  adv_id       text NOT NULL,
  title        text NOT NULL,
  cve          text,
  cvss         numeric(3,1),
  severity     text NOT NULL CHECK (severity IN ('critical','high','medium','low','unknown')),
  min_version  text,
  min_op       text CHECK (min_op IN ('lt','le','gt','ge','eq')),
  max_version  text,
  max_op       text CHECK (max_op IN ('lt','le','gt','ge','eq')),
  unfixed      boolean NOT NULL DEFAULT false,
  link         text,
  PRIMARY KEY (kind, slug, adv_id),
  FOREIGN KEY (kind, slug) REFERENCES wp_advisory_source(kind, slug) ON DELETE CASCADE
);

-- Befunde je Instanz (erstes Auftreten bleibt erhalten, solange der Befund besteht)
CREATE TABLE wp_vuln (
  instance_id    uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('core','plugin','theme')),
  slug           text NOT NULL,
  adv_id         text NOT NULL,
  version        text NOT NULL,
  title          text NOT NULL,
  cve            text,
  cvss           numeric(3,1),
  severity       text NOT NULL,
  fixed_in       text,
  link           text,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, kind, slug, adv_id)
);

CREATE TABLE wp_scan (
  instance_id      uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  checked_at       timestamptz NOT NULL,
  core_modified    text[] NOT NULL DEFAULT '{}',
  plugin_modified  text[] NOT NULL DEFAULT '{}',
  uploads_php      text[] NOT NULL DEFAULT '{}',
  patterns         text[] NOT NULL DEFAULT '{}',
  clamav           text[]
);

CREATE TABLE wp_run (
  id           uuid PRIMARY KEY,
  instance_id  uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('update','scan','restore','login')),
  state        text NOT NULL CHECK (state IN ('running','ok','fail','rolled_back')),
  summary      text NOT NULL DEFAULT '',
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  snapshot     text CHECK (snapshot ~ '^update-[0-9]{14}$'),
  visual_diff  numeric(5,2),
  error        text,
  actor_id     uuid
);
CREATE INDEX wp_run_instance_idx ON wp_run (instance_id, started_at DESC);
-- höchstens ein laufender Auftrag je Instanz
CREATE UNIQUE INDEX wp_run_one_running ON wp_run (instance_id) WHERE state = 'running';
CREATE TABLE wp_run_step (
  run_id    uuid NOT NULL REFERENCES wp_run(id) ON DELETE CASCADE,
  step      text NOT NULL,
  position  integer NOT NULL,
  state     text NOT NULL CHECK (state IN ('running','ok','fail','warn')),
  msg       text NOT NULL DEFAULT '',
  PRIMARY KEY (run_id, step)
);

-- Bildvergleich der wichtigsten Seiten (letzter Vergleich je Seite)
CREATE TABLE wp_visual (
  instance_id  uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  path         text NOT NULL CHECK (path ~ '^/[^\s]{0,300}$'),
  diff         numeric(5,2),
  compared_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, path)
);

-- Ablauf der Domain (RDAP bzw. Registrar)
CREATE TABLE instance_domain_expiry (
  instance_id  uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  domain       text NOT NULL,
  expires_at   date,
  source       text,
  checked_at   timestamptz,
  error        text
);

-- Monatsberichte (eine Datei je Instanz und Monat)
CREATE TABLE wp_report (
  instance_id  uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  month        date NOT NULL,
  file_id      uuid REFERENCES file(id) ON DELETE SET NULL,
  sent_to      text,
  sent_at      timestamptz,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, month)
);

-- Verfügbarkeit je Instanz und Tag aus Uptime Kuma (jede Minute eine Abfrage; für den Monatsbericht)
CREATE TABLE instance_uptime_day (
  instance_id  uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  day          date NOT NULL,
  up           integer NOT NULL DEFAULT 0,
  total        integer NOT NULL DEFAULT 0,
  PRIMARY KEY (instance_id, day)
);
