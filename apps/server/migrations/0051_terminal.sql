-- 7.1 Terminal und Snippets wie Altversion (CMX Server + Termix, Migration 010/029): SSH-Port und -Benutzer je Server,
-- Installationspfad je Instanz, Zuordnung Server ↔ Termix-Host (ohne SSH-Geheimnisse) und Ausführungsprotokoll.
ALTER TABLE server
  ADD COLUMN ssh_port int NOT NULL DEFAULT 22 CHECK (ssh_port BETWEEN 1 AND 65535),
  ADD COLUMN ssh_user text NOT NULL DEFAULT '' CHECK (ssh_user = '' OR ssh_user ~ '^[a-zA-Z0-9_][a-zA-Z0-9_.@-]{0,127}$');
ALTER TABLE instance
  ADD COLUMN install_path text NOT NULL DEFAULT '' CHECK (install_path = '' OR (install_path ~ '^/' AND length(install_path) <= 2048));

CREATE TABLE server_termix_link (
  server_id    uuid PRIMARY KEY REFERENCES server(id) ON DELETE CASCADE,
  host_id      int NOT NULL CHECK (host_id > 0),
  origin       text NOT NULL,
  -- zuletzt übertragene Verbindungsdaten (Konflikterkennung, falls in Termix geändert)
  name         text NOT NULL,
  address      text NOT NULL,
  port         int NOT NULL,
  username     text NOT NULL,
  synced_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE snippet_execution (
  id             uuid PRIMARY KEY,
  snippet_id     uuid REFERENCES snippet(id) ON DELETE SET NULL,
  snippet_name   text NOT NULL,
  content_sha256 bytea NOT NULL,
  object_type    text NOT NULL CHECK (object_type IN ('server','instance')),
  object_id      uuid NOT NULL,
  server_id      uuid NOT NULL,
  actor_id       uuid REFERENCES app_user(id),
  state          text NOT NULL CHECK (state IN ('prepared','running','succeeded','failed','unknown','expired')),
  exit_code      int,
  created_at     timestamptz NOT NULL DEFAULT now(),
  started_at     timestamptz,
  finished_at    timestamptz
);
CREATE INDEX snippet_execution_object_idx ON snippet_execution (object_type, object_id, created_at DESC);
