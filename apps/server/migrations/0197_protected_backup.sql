-- Geschützt ausgelagerte Sicherungen (31.12.2026, Reiny, Regel 183): Löschsperre im S3-Speicher, Aufbewahrung 30 Tage und
-- 12 Monatsstände, Zusatzdienste als eigene Quelle und die regelmässige Probe des Zurückspielens.
-- Behoben: „services“ fehlte in der erlaubten Quelle – der erste Lauf mit Zusatzdiensten wäre daran gescheitert.
ALTER TABLE backup_snapshot DROP CONSTRAINT backup_snapshot_source_check;
ALTER TABLE backup_snapshot ADD CONSTRAINT backup_snapshot_source_check CHECK (source IN ('database','storage','pocket-id','rustdesk','services'));

ALTER TABLE backup_settings DROP CONSTRAINT backup_settings_retention_check;
ALTER TABLE backup_settings ADD CONSTRAINT backup_settings_retention_check CHECK (retention IN ('protected','keep_all','standard'));
ALTER TABLE backup_settings ALTER COLUMN retention SET DEFAULT 'protected';
-- Löschsperre gewünscht; lock_proved_at = letzter bestandener Löschversuch (null = nie bestanden)
ALTER TABLE backup_settings ADD COLUMN object_lock boolean NOT NULL DEFAULT true;
ALTER TABLE backup_settings ADD COLUMN lock_proved_at timestamptz;
-- Zeitplan nach dem nächtlichen Export der Zusatzdienste (02:15, dauert bis zu einer halben Stunde)
ALTER TABLE backup_settings ALTER COLUMN schedule_time SET DEFAULT '03:30';
ALTER TABLE backup_settings ALTER COLUMN schedule_enabled SET DEFAULT true;
-- Schon verbundene Speicher laufen unverändert weiter; noch nicht eingerichtete erhalten die neuen Vorgaben
UPDATE backup_settings SET object_lock = false WHERE connected;
UPDATE backup_settings SET retention = 'protected', schedule_enabled = true, schedule_time = CASE schedule_time WHEN '02:30' THEN '03:30' ELSE schedule_time END WHERE NOT connected;
-- Ein Bucket je CMX One, darin ein Ordner für CMX One; daneben bleibt Platz für die Sicherungen der Websites (sites/)
ALTER TABLE backup_settings ALTER COLUMN prefix SET DEFAULT 'cmx-one/';
UPDATE backup_settings SET prefix = 'cmx-one/' WHERE NOT connected AND bucket = '' AND prefix = '';
