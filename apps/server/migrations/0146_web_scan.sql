-- WebScan (Reiny 24.12.2026): Internetanschluss und Domains eines Kunden von aussen prüfen, wahlweise von einem eigenen Scanner-Server aus
CREATE TABLE web_scan (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  server_id uuid REFERENCES server (id) ON DELETE SET NULL,
  scanner text NOT NULL,
  targets text[] NOT NULL DEFAULT '{}',
  domains text[] NOT NULL DEFAULT '{}',
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'succeeded', 'failed')),
  step text NOT NULL DEFAULT '',
  error text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  actor_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  report_file_id uuid REFERENCES file (id) ON DELETE SET NULL,
  data_file_id uuid REFERENCES file (id) ON DELETE SET NULL,
  ports integer NOT NULL DEFAULT 0,
  findings integer NOT NULL DEFAULT 0,
  urgent integer NOT NULL DEFAULT 0,
  blocked boolean NOT NULL DEFAULT false
);
CREATE INDEX web_scan_started_idx ON web_scan (started_at DESC);
-- höchstens ein Scan gleichzeitig
CREATE UNIQUE INDEX web_scan_running_idx ON web_scan (state) WHERE state = 'running';
