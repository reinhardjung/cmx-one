-- 7.2 Plattformdienste wie Altversion (CMX Server → Sicherheit → Verbundene Dienste): Dienste nur aus der
-- Installationskonfiguration, lesende Prüfaufträge über den Plattform-Worker, Prüfabläufe, begrenzter Supportzugang.
CREATE TABLE platform_service (
  id              uuid PRIMARY KEY,
  key             text NOT NULL UNIQUE CHECK (key IN ('cmx-one','pocket-id','termix','ollama','rustdesk','backup','mirotalk')),
  name            text NOT NULL,
  -- Anzeige des Ziels; geprüft wird immer die aktuelle Konfiguration, nie dieser Text
  endpoint        text NOT NULL,
  enabled         boolean NOT NULL DEFAULT true,
  state           text NOT NULL DEFAULT 'not_configured' CHECK (state IN ('not_configured','reachable','authorized','incompatible','degraded','denied','unknown')),
  observed_version text,
  result_code     text NOT NULL DEFAULT '',
  checked_at      timestamptz,
  version         int NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform_run (
  id          uuid PRIMARY KEY,
  actor_id    uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  request_key text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_key)
);

CREATE TABLE platform_support_grant (
  id              uuid PRIMARY KEY,
  manager_id      text NOT NULL CHECK (manager_id ~ '^[A-Za-z0-9._-]{1,128}$'),
  manager_origin  text NOT NULL CHECK (manager_origin ~ '^https://[a-z0-9.-]+(:[0-9]{1,5})?$'),
  manager_subject text NOT NULL CHECK (length(manager_subject) BETWEEN 1 AND 255),
  service_id      uuid NOT NULL REFERENCES platform_service(id) ON DELETE CASCADE,
  token_hash      bytea NOT NULL UNIQUE,
  request_key     text NOT NULL,
  created_by      uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  revoked_at      timestamptz,
  last_used_at    timestamptz,
  UNIQUE (created_by, request_key)
);

CREATE TABLE platform_action (
  id           uuid PRIMARY KEY,
  action_key   text NOT NULL CHECK (action_key = 'health.check'),
  service_id   uuid NOT NULL REFERENCES platform_service(id) ON DELETE CASCADE,
  state        text NOT NULL CHECK (state IN ('queued','running','succeeded','failed','unknown_result','cancelled')),
  intent_hash  bytea NOT NULL,
  actor_id     uuid REFERENCES app_user(id) ON DELETE SET NULL,
  grant_id     uuid REFERENCES platform_support_grant(id) ON DELETE SET NULL,
  run_id       uuid REFERENCES platform_run(id) ON DELETE CASCADE,
  request_key  text,
  result_code  text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  lease_until  timestamptz
);
CREATE UNIQUE INDEX platform_action_request ON platform_action (actor_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX platform_action_queue ON platform_action (state, created_at) WHERE state IN ('queued','running');
CREATE INDEX platform_action_service ON platform_action (service_id, created_at DESC);

CREATE TABLE platform_worker (
  id      int PRIMARY KEY CHECK (id = 1),
  seen_at timestamptz NOT NULL
);
