-- Zuordnung von Snippets entfällt (Reiny 24.12.2026, Regel 128): massgebend ist nur „Verfügbar für“. Bestehende Werte
-- bleiben stehen, dürfen aber das endgültige Löschen eines Servers bzw. einer Instanz nicht mehr verhindern.
ALTER TABLE snippet
  DROP CONSTRAINT snippet_server_id_fkey,
  DROP CONSTRAINT snippet_instance_id_fkey,
  ADD CONSTRAINT snippet_server_id_fkey FOREIGN KEY (server_id) REFERENCES server(id) ON DELETE SET NULL,
  ADD CONSTRAINT snippet_instance_id_fkey FOREIGN KEY (instance_id) REFERENCES instance(id) ON DELETE SET NULL;
