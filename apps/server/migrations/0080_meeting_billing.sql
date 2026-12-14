-- Meetings abrechnen (Entscheid 14.12.2026): Artikel (z. B. „Beratung 60 Min.“) und der Beleg, mit dem abgerechnet wurde.
ALTER TABLE video_meeting ADD COLUMN article_id uuid REFERENCES article(id) ON DELETE SET NULL;
ALTER TABLE video_meeting ADD COLUMN receipt_id uuid REFERENCES receipt(id) ON DELETE SET NULL;
