-- Handbücher auf dem System-Dashboard (Regel 185, Reiny 31.12.2026): wann eine Person ein Handbuch zuletzt geöffnet hat.
-- Eine Zeile je Person und Datei, nur für Dateien im Ordner «Handbücher».
CREATE TABLE file_view (
  user_id   uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  file_id   uuid NOT NULL REFERENCES file(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, file_id)
);
CREATE INDEX file_view_file_idx ON file_view (file_id);
