-- Server-Notizen bei Updates (Reiny 19.12.2026): Updates von CMX One und der Zusatzdienste erscheinen als Notiz am
-- eigenen Server. Gemerkt wird, welche Update-Läufe schon notiert sind (jede Notiz nur einmal) und welche Version von
-- CMX One zuletzt lief (key 'cmx-version', value = Version).
CREATE TABLE update_note_seen (
  key        text PRIMARY KEY,
  value      text,
  noted_at   timestamptz NOT NULL DEFAULT now()
);
