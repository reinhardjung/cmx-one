-- Meeting-Transkript (Reiny 19.12.2026): MiroTalk nimmt auf Knopfdruck je Person eine Tonspur auf dem eigenen Server
-- auf; CMX lässt sie vom lokalen Whisper abschreiben und legt das Transkript mit Namen (und, wenn die lokale KI
-- eingerichtet ist, eine kurze Zusammenfassung) in der Notiz des Meetings ab. Die Tonspuren werden danach gelöscht.
ALTER TABLE video_meeting DROP CONSTRAINT IF EXISTS video_meeting_note_check;
ALTER TABLE video_meeting ADD CONSTRAINT video_meeting_note_check CHECK (length(note) <= 200000);

CREATE TABLE meeting_recording (
  folder       text PRIMARY KEY CHECK (folder ~ '^ServerRec_[A-Za-z0-9_.-]{1,200}$'),
  meeting_id   uuid REFERENCES video_meeting(id) ON DELETE SET NULL,
  room         text NOT NULL DEFAULT '',
  started_at   timestamptz,
  state        text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed','unassigned')),
  attempts     int NOT NULL DEFAULT 0,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX meeting_recording_open_idx ON meeting_recording (created_at) WHERE state IN ('queued','running');
