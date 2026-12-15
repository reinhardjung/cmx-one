-- Entscheid 15.12.2026: kein eigener Ablagebereich „DMS“ mehr – das ganze Modul Dateien ist das Dokumentenmanagement.
-- Vorhandene DMS-Ordner und -Dateien wandern in einen Ordner „DMS“ unter Dateien (nichts wird gelöscht).
DO $$
DECLARE
  target uuid;
  fname text := 'DMS';
BEGIN
  IF EXISTS (SELECT 1 FROM file WHERE area = 'dms') OR EXISTS (SELECT 1 FROM folder WHERE area = 'dms') THEN
    IF EXISTS (SELECT 1 FROM folder WHERE area = 'files' AND parent_id IS NULL AND name = fname) THEN
      fname := 'DMS (übernommen)';
    END IF;
    target := gen_random_uuid();
    INSERT INTO folder (id, name, parent_id, area) VALUES (target, fname, NULL, 'files');
    UPDATE folder SET parent_id = target WHERE area = 'dms' AND parent_id IS NULL;
    UPDATE folder SET area = 'files' WHERE area = 'dms';
    UPDATE file SET folder_id = target WHERE area = 'dms' AND folder_id IS NULL;
    UPDATE file SET area = 'files' WHERE area = 'dms';
  END IF;
  UPDATE dav_lock SET area = 'files' WHERE area = 'dms';
  UPDATE dav_hidden_file SET area = 'files' WHERE area = 'dms';
END $$;
