-- Meetings wie alle Listen (Entscheid 15.12.2026): Zeilenmenü Bearbeiten, Duplizieren, Archivieren, In Papierkorb.
-- Gelöschte Meetings liegen im Papierkorb (deleted_at) und werden nach der Frist endgültig entfernt.
ALTER TABLE video_meeting ADD COLUMN archived boolean NOT NULL DEFAULT false;
ALTER TABLE video_meeting ADD COLUMN deleted_at timestamptz;
CREATE INDEX video_meeting_deleted_idx ON video_meeting (deleted_at) WHERE deleted_at IS NOT NULL;
