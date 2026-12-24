-- Externe Server (Reiny 24.12.2026, Regel 123): eingetragen, aber nicht von CMX One verwaltet (kein Zugang, keine Updates, keine Überwachung)
ALTER TABLE server ADD COLUMN external boolean NOT NULL DEFAULT false;
-- WebScan: der geprüfte Server aus der Liste; Berichte bleiben, auch wenn er gelöscht wird
ALTER TABLE web_scan ADD COLUMN target_server_id uuid REFERENCES server (id) ON DELETE SET NULL;
CREATE INDEX web_scan_target_idx ON web_scan (target_server_id) WHERE target_server_id IS NOT NULL;

-- NetScan (Regel 124): welches Netz wann von wem gescannt wurde. Der Kunde ist ein Kontakt, ein freier Name oder beides
CREATE TABLE net_network (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  contact_id uuid REFERENCES contact (id) ON DELETE SET NULL,
  cidr text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE net_scan (
  id uuid PRIMARY KEY,
  network_id uuid NOT NULL REFERENCES net_network (id) ON DELETE CASCADE,
  -- Zeit auf dem Rechner, der gescannt hat (ohne Zeitzone, wie in der inventur.json)
  scanned_at timestamp NOT NULL,
  router text NOT NULL DEFAULT '',
  -- MAC-Adresse des Routers: erkennt dasselbe Netz wieder, auch wenn mehrere Kunden 192.168.1.0/24 haben
  router_mac text NOT NULL DEFAULT '',
  devices integer NOT NULL DEFAULT 0,
  findings integer NOT NULL DEFAULT 0,
  report_file_id uuid REFERENCES file (id) ON DELETE SET NULL,
  data_file_id uuid REFERENCES file (id) ON DELETE SET NULL,
  actor_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX net_scan_network_idx ON net_scan (network_id, scanned_at DESC);
