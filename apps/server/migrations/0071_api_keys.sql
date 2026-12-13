-- KI-Zugang (MCP): persönliche API-Schlüssel je Benutzer. Nur der SHA-256 wird gespeichert, der Schlüssel einmal
-- angezeigt. Rechte: read (lesen), write (zusätzlich anlegen/ändern, Belege nur als Entwurf), deploy (zusätzlich
-- freigegebene Website-Auslieferungen). Löschen, Tresor, Zugangsdaten, Bank und Terminal sind über MCP nie erreichbar.
CREATE TABLE api_key (
  id           uuid PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  label        text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  scope        text NOT NULL CHECK (scope IN ('read', 'write', 'deploy')),
  token_hash   bytea NOT NULL UNIQUE,
  prefix       text NOT NULL CHECK (prefix ~ '^cmx_[a-z0-9]{6}$'),
  expires_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  last_used_ip text
);
CREATE INDEX api_key_user_idx ON api_key (user_id);
