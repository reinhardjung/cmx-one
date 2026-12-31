-- Virenschutz (Regel 188, Reiny 31.12.2026): Dateien, deren Prüfung noch aussteht oder die gesperrt bzw. freigegeben sind.
-- Geprüfte Dateien ohne Fund und Dateien von vor dem Virenschutz haben keine Zeile.
CREATE TABLE virus_scan (
  storage_key text PRIMARY KEY,
  name        text NOT NULL DEFAULT '',
  source      text NOT NULL DEFAULT '',
  state       text NOT NULL CHECK (state IN ('pending','infected','released','skipped')),
  signature   text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  checked_at  timestamptz
);
CREATE INDEX virus_scan_state_idx ON virus_scan (state, created_at);
