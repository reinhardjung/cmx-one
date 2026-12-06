-- Phase 6: Überwachung über Beszel (Server) und Uptime Kuma (Instanzen). Der Poller schreibt die letzten Messwerte;
-- RAM/Festplatte übernimmt er zusätzlich in server.ram_usage_percent/disk_usage_percent (ohne Versionswechsel).
CREATE TABLE monitoring_server (
  server_id      uuid PRIMARY KEY REFERENCES server(id) ON DELETE CASCADE,
  cpu_percent    numeric(5,1),
  ram_percent    numeric(5,1),
  disk_percent   numeric(5,1),
  uptime_seconds bigint,
  reported_at    timestamptz,
  system_name    text NOT NULL,
  polled_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE monitoring_instance (
  instance_id  uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  state        text NOT NULL CHECK (state IN ('up','down','unknown')),
  response_ms  int,
  checked_at   timestamptz,
  monitor_name text NOT NULL,
  polled_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE monitoring_source (
  source      text PRIMARY KEY CHECK (source IN ('beszel','uptime-kuma')),
  last_run_at timestamptz NOT NULL,
  last_ok_at  timestamptz,
  error_code  text CHECK (error_code IS NULL OR error_code IN ('denied','unreachable','timeout','http_error','invalid_response')),
  matched     int NOT NULL DEFAULT 0,
  total       int NOT NULL DEFAULT 0
);
-- Plattformdienste (7.2): neue Dienste
ALTER TABLE platform_service DROP CONSTRAINT IF EXISTS platform_service_key_check;
ALTER TABLE platform_service ADD CONSTRAINT platform_service_key_check CHECK (key IN ('cmx-one','pocket-id','termix','ollama','rustdesk','backup','mirotalk','beszel','uptime-kuma'));
