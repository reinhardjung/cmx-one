-- Temp-Domain (Stage) und Live je Instanz (Entscheid 20.12.2026): neue Astro-Websites laufen zuerst unter
-- <domain-mit-bindestrichen>.<Domain des Hosting-Servers>; „Auf Live übernehmen“ schaltet die gewünschte Domain auf.
CREATE TABLE instance_stage (
  instance_id  uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  stage_domain text NOT NULL UNIQUE CHECK (stage_domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  live_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE hosting_run DROP CONSTRAINT IF EXISTS hosting_run_kind_check;
ALTER TABLE hosting_run ADD CONSTRAINT hosting_run_kind_check CHECK (kind IN ('bootstrap','create','deploy','promote','rollback','backup','remove'));
