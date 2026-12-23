-- Claude für Websites (Reiny 23.12.2026): eigener API-Schlüssel je Installation, Kostengrenzen, Läufe mit Verbrauch.
-- Genau eine Ausnahme von „keine externen KI-Dienste“ (SECURITY.md, ADR-05): nur Websites generieren.
CREATE TABLE claude_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  -- mit dem Instanzschlüssel verschlüsselt; wird nie ausgeliefert
  api_key bytea,
  model text NOT NULL DEFAULT 'claude-opus-5-6',
  run_limit_micro bigint NOT NULL DEFAULT 5000000 CHECK (run_limit_micro > 0),
  month_limit_micro bigint NOT NULL DEFAULT 50000000 CHECK (month_limit_micro > 0),
  version int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO claude_settings (id) VALUES (1);

-- Zustimmung zu den AGB (Ziffer „Website mit Claude erstellen“) beim Einschalten: wer, wann, welche Fassung. Nur anhängen.
CREATE TABLE claude_terms_acceptance (
  version text PRIMARY KEY,
  user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  -- Name bleibt als Nachweis, auch wenn das Konto gelöscht wird
  user_name text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now()
);

-- Ein Lauf „Mit Claude generieren“. Beträge in Millionstel USD. Nicht gespeichert: Schlüssel, Denkblöcke, Gesprächsverlauf.
CREATE TABLE site_generation (
  id uuid PRIMARY KEY,
  -- bleibt für den Monatsverbrauch erhalten, auch wenn die Instanz endgültig gelöscht wird
  instance_id uuid REFERENCES instance (id) ON DELETE SET NULL,
  actor_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'succeeded', 'failed', 'cancelled', 'interrupted')),
  -- laufende Nummer der gespeicherten Fassung, erst mit dem Commit vergeben
  version_no int,
  model text NOT NULL,
  served_model text NOT NULL DEFAULT '',
  change_request text NOT NULL DEFAULT '',
  run_limit_micro bigint NOT NULL,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  cache_read_tokens bigint NOT NULL DEFAULT 0,
  cache_write_tokens bigint NOT NULL DEFAULT 0,
  cost_micro bigint NOT NULL DEFAULT 0,
  -- Höchstkosten des gerade laufenden Aufrufs; zählt gegen beide Grenzen, bis die Antwort da ist
  reserved_micro bigint NOT NULL DEFAULT 0,
  rounds int NOT NULL DEFAULT 0,
  base_commit text,
  commit text,
  summary text NOT NULL DEFAULT '',
  error text,
  cancel_requested boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now(),
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX site_generation_one_running ON site_generation (instance_id) WHERE state = 'running';
CREATE INDEX site_generation_instance ON site_generation (instance_id, started_at DESC);
CREATE INDEX site_generation_month ON site_generation (started_at);
