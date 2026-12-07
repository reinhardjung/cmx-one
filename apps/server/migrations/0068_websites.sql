-- Modul „Websites“ (Entscheid 07.12.2026): Astro-Websites aus Forgejo-Repos. Eine Website ist eine Instanz vom Typ
-- „Astro“ (1:1). Builds meldet die CI signiert; ausgeliefert wird über den CMX-Zugang des Servers.
CREATE TABLE website (
  instance_id    uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  site_type      text NOT NULL CHECK (site_type IN ('static','server')),
  repo_owner     text CHECK (repo_owner IS NULL OR repo_owner ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  repo_name      text CHECK (repo_name IS NULL OR repo_name ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  default_branch text NOT NULL DEFAULT 'main' CHECK (default_branch ~ '^[A-Za-z0-9._/-]{1,100}$'),
  repo_error     text,
  -- Geheimnis für die Build-Meldung der CI (mit dem Instanzschlüssel verschlüsselt)
  hook_secret    bytea NOT NULL,
  port           int UNIQUE CHECK (port IS NULL OR port BETWEEN 20000 AND 29999),
  version        int NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (repo_owner, repo_name)
);

CREATE TABLE website_domain (
  instance_id uuid NOT NULL REFERENCES website(instance_id) ON DELETE CASCADE,
  position    int NOT NULL,
  domain      text NOT NULL CHECK (domain ~ '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  PRIMARY KEY (instance_id, position),
  UNIQUE (domain)
);

CREATE TABLE website_env (
  instance_id uuid NOT NULL REFERENCES website(instance_id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (name ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  value       text NOT NULL CHECK (length(value) <= 4000),
  PRIMARY KEY (instance_id, name)
);

CREATE TABLE website_secret (
  instance_id uuid NOT NULL REFERENCES website(instance_id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (name ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  value       bytea NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, name)
);

CREATE TABLE website_build (
  instance_id uuid NOT NULL REFERENCES website(instance_id) ON DELETE CASCADE,
  commit      text NOT NULL CHECK (commit ~ '^[a-f0-9]{40}$'),
  built_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, commit)
);
CREATE INDEX website_build_recent ON website_build (instance_id, built_at DESC);

CREATE TABLE website_deploy (
  id           uuid PRIMARY KEY,
  instance_id  uuid NOT NULL REFERENCES website(instance_id) ON DELETE CASCADE,
  commit       text NOT NULL CHECK (commit ~ '^[a-f0-9]{40}$'),
  trigger      text NOT NULL CHECK (trigger IN ('build','manual','rollback')),
  state        text NOT NULL CHECK (state IN ('queued','running','succeeded','failed','unknown_result','cancelled')),
  intent_hash  bytea,
  request_key  text,
  actor_id     uuid REFERENCES app_user(id) ON DELETE SET NULL,
  exit_code    int,
  output       text NOT NULL DEFAULT '',
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz,
  lease_until  timestamptz
);
CREATE UNIQUE INDEX website_deploy_request ON website_deploy (actor_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX website_deploy_queue ON website_deploy (state, created_at) WHERE state IN ('queued','running');
CREATE INDEX website_deploy_instance ON website_deploy (instance_id, created_at DESC);
-- höchstens eine Auslieferung je Website gleichzeitig
CREATE UNIQUE INDEX website_deploy_one_active ON website_deploy (instance_id) WHERE state IN ('queued','running');
