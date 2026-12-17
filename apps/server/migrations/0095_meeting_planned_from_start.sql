-- Meetings ohne Planung (17.12.2026): „Geplant am“/„Uhrzeit“ zeigen den Start, wenn nichts geplant war.
UPDATE video_meeting SET planned_at = started_at WHERE planned_at IS NULL AND started_at IS NOT NULL;
