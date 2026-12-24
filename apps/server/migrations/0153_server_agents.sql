-- Überwachungs-Agenten auf jedem verwalteten Server (Reiny 24.12.2026, Regel 131)
ALTER TABLE hosting_run DROP CONSTRAINT IF EXISTS hosting_run_kind_check;
ALTER TABLE hosting_run ADD CONSTRAINT hosting_run_kind_check CHECK (kind IN ('bootstrap','create','deploy','promote','rollback','backup','remove','agents'));
CREATE TABLE server_agents (
  server_id  uuid PRIMARY KEY REFERENCES server(id) ON DELETE CASCADE,
  -- Prüfsumme von Skript und eingeschalteten Diensten: ändert sie sich, läuft die Einrichtung einmal neu
  setup_hash text NOT NULL,
  state      text NOT NULL CHECK (state IN ('ok','fail')),
  result     text NOT NULL DEFAULT '',
  tries      integer NOT NULL DEFAULT 0,
  checked_at timestamptz NOT NULL DEFAULT now(),
  -- nur bei „fail“: nächster Versuch
  retry_at   timestamptz
);
