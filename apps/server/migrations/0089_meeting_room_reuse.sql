-- Meetings (Entscheid 16.12.2026): Neustart eines beendeten Meetings nutzt denselben MiroTalk-Raum,
-- damit der Einladungslink der Gäste gültig bleibt. Jede Sitzung bleibt ein eigener Eintrag (Dauer, Tätigkeit).
ALTER TABLE video_meeting DROP CONSTRAINT IF EXISTS video_meeting_room_key;
CREATE INDEX IF NOT EXISTS video_meeting_room_idx ON video_meeting (room);
