-- 7.4 Host-Sicherheit wie Altversion (HostSecurity, WordPressSecurity, Platform Host-Reparatur): Sicherheitsstatus je
-- Server (nur lesend über den CMX-Zugang), WAF-Richtlinie und GeoBlocking je WordPress-Domain im festen CMX-Layout
-- (/etc/caddy/cmx/<domain>.caddy), Schwachstellen aus Wordfence Intelligence, Serveraufträge inkl. Host-Reparatur.
CREATE TABLE host_security (
  server_id         uuid PRIMARY KEY REFERENCES server(id) ON DELETE CASCADE,
  checked_at        timestamptz,
  caddy             text NOT NULL DEFAULT 'unknown',
  coraza            text NOT NULL DEFAULT 'unknown',
  geoip             text NOT NULL DEFAULT 'unknown',
  cmx_layout        text NOT NULL DEFAULT 'unknown',
  crowdsec          text NOT NULL DEFAULT 'unknown',
  crowdsec_bouncers int,
  wazuh             text NOT NULL DEFAULT 'unknown',
  wazuh_connection  text NOT NULL DEFAULT 'unknown',
  wazuh_fim         text NOT NULL DEFAULT 'unknown',
  firewall          text NOT NULL DEFAULT 'unknown',
  ssh_password_auth text NOT NULL DEFAULT 'unknown',
  ssh_root_login    text NOT NULL DEFAULT 'unknown',
  security_updates  int,
  reboot_required   boolean,
  sudo              boolean,
  geo_db_at         timestamptz,
  error             text,
  error_at          timestamptz
);

CREATE TABLE host_security_domain (
  server_id uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  domain    text NOT NULL,
  waf_mode  text NOT NULL,
  geo       text NOT NULL DEFAULT 'off',
  imported  boolean NOT NULL,
  PRIMARY KEY (server_id, domain)
);

CREATE TABLE host_security_event (
  id        bigserial PRIMARY KEY,
  server_id uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  at        timestamptz NOT NULL,
  domain    text,
  rule_id   int NOT NULL,
  message   text NOT NULL DEFAULT '',
  uri       text NOT NULL DEFAULT ''
);
CREATE INDEX host_security_event_server ON host_security_event (server_id, at DESC);

CREATE TABLE host_security_decision (
  id        bigserial PRIMARY KEY,
  server_id uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  value     text NOT NULL,
  scope     text NOT NULL DEFAULT '',
  origin    text NOT NULL DEFAULT '',
  scenario  text NOT NULL DEFAULT '',
  duration  text NOT NULL DEFAULT ''
);
CREATE INDEX host_security_decision_server ON host_security_decision (server_id);

-- gestoppte Container (zuletzt gelesen) für die Host-Reparatur
CREATE TABLE host_container (
  server_id    uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  container_id text NOT NULL CHECK (container_id ~ '^[a-f0-9]{64}$'),
  image_id     text NOT NULL CHECK (image_id ~ '^sha256:[a-f0-9]{64}$'),
  name         text NOT NULL,
  project      text NOT NULL DEFAULT '',
  service      text NOT NULL DEFAULT '',
  state        text NOT NULL,
  observed_at  timestamptz NOT NULL,
  PRIMARY KEY (server_id, container_id)
);

-- Sollwert je WordPress-Instanz (versioniert); angewendet wird nach Freigabe
CREATE TABLE wp_security_policy (
  instance_id       uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  waf_mode          text NOT NULL DEFAULT 'detection' CHECK (waf_mode IN ('off','detection','blocking')),
  anomaly_threshold int NOT NULL DEFAULT 5 CHECK (anomaly_threshold BETWEEN 5 AND 100),
  geo_mode          text NOT NULL DEFAULT 'off' CHECK (geo_mode IN ('off','allow','block')),
  geo_countries     text NOT NULL DEFAULT '' CHECK (geo_countries ~ '^([A-Z]{2}(,[A-Z]{2}){0,99})?$'),
  version           int NOT NULL DEFAULT 1,
  applied_version   int,
  applied_at        timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid REFERENCES app_user(id) ON DELETE SET NULL
);

CREATE TABLE wp_waf_exclusion (
  instance_id uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  position    int NOT NULL,
  rule_id     int NOT NULL CHECK (rule_id BETWEEN 900000 AND 999999),
  exact_path  text NOT NULL CHECK (exact_path ~ '^/[A-Za-z0-9._~/%-]{0,255}$'),
  reason      text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  PRIMARY KEY (instance_id, position)
);

-- Schwachstellendatenquelle (Wordfence Intelligence), Schlüssel mit dem Instanzschlüssel verschlüsselt
CREATE TABLE vuln_source (
  id         int PRIMARY KEY CHECK (id = 1),
  api_key    bytea,
  state      text NOT NULL DEFAULT 'not_configured' CHECK (state IN ('not_configured','configured','fetching','available','unavailable')),
  checked_at timestamptz,
  error      text,
  advisories int NOT NULL DEFAULT 0,
  version    int NOT NULL DEFAULT 0
);
INSERT INTO vuln_source (id) VALUES (1);

-- nur Hinweise zu installierten Slugs (Plugins/Themes/Core) werden behalten
CREATE TABLE vuln_advisory (
  id            text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('core','plugin','theme')),
  slug          text NOT NULL,
  title         text NOT NULL,
  cve           text,
  cvss          numeric(3,1),
  from_version  text NOT NULL DEFAULT '*',
  from_incl     boolean NOT NULL DEFAULT true,
  to_version    text NOT NULL DEFAULT '*',
  to_incl       boolean NOT NULL DEFAULT true,
  patched       text NOT NULL DEFAULT '',
  reference_url text NOT NULL DEFAULT '',
  published     timestamptz,
  PRIMARY KEY (id, kind, slug, from_version, to_version)
);
CREATE INDEX vuln_advisory_slug ON vuln_advisory (kind, slug);

-- Serveraufträge: Sicherheitsstatus, Container lesen, Container starten (Reparatur), WAF/GeoBlocking anwenden
CREATE TABLE server_job (
  id            uuid PRIMARY KEY,
  server_id     uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  action        text NOT NULL CHECK (action IN ('security_status','containers','container_start','waf_apply')),
  instance_id   uuid REFERENCES instance(id) ON DELETE CASCADE,
  policy_version int,
  container_id  text CHECK (container_id IS NULL OR container_id ~ '^[a-f0-9]{64}$'),
  image_id      text CHECK (image_id IS NULL OR image_id ~ '^sha256:[a-f0-9]{64}$'),
  window_start  timestamptz,
  window_end    timestamptz,
  state         text NOT NULL CHECK (state IN ('queued','running','succeeded','failed','unknown_result','cancelled','expired')),
  intent_hash   bytea,
  request_key   text,
  actor_id      uuid REFERENCES app_user(id) ON DELETE SET NULL,
  exit_code     int,
  output        text NOT NULL DEFAULT '',
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  lease_until   timestamptz
);
CREATE UNIQUE INDEX server_job_request ON server_job (actor_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX server_job_queue ON server_job (state, created_at) WHERE state IN ('queued','running');
CREATE INDEX server_job_server ON server_job (server_id, created_at DESC);
CREATE UNIQUE INDEX server_job_one_change ON server_job (server_id) WHERE state IN ('queued','running') AND action IN ('container_start','waf_apply');
