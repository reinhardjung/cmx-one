-- Handbücher (Regel 180, Reiny 31.12.2026): Der Ordner «CMX One», den CMX unter Dateien selbst angelegt hat, heisst neu
-- «Handbücher» und liegt im Bereich Support. Es bleiben dieselben Dateien (Verknüpfungen, Links und Versionen gelten
-- weiter); auch was jemand selbst dort abgelegt hat, zieht mit. Ein von Hand angelegter Ordner «CMX One» bleibt, nur das
-- von CMX gepflegte Dokument darin zieht um. folder.auto_key = 'handbooks' merkt den Ordner auch nach dem Umbenennen.
DO $$
DECLARE
  src folder;
  dst uuid;
  tree uuid[];
  sub record;
  n int;
  label text;
BEGIN
  SELECT * INTO src FROM folder WHERE area = 'files' AND parent_id IS NULL AND name = 'CMX One' LIMIT 1;
  IF src.id IS NULL THEN RETURN; END IF;
  SELECT id INTO dst FROM folder WHERE area = 'support' AND parent_id IS NULL AND lower(normalize(name, NFC)) = lower('Handbücher') LIMIT 1;

  IF src.created_by IS NOT NULL THEN
    -- von Hand angelegt: Ordner bleibt, nur die Systemdokumente ziehen um
    IF NOT EXISTS (SELECT 1 FROM file f JOIN system_document s ON s.file_id = f.id WHERE f.folder_id = src.id) THEN RETURN; END IF;
    IF dst IS NULL THEN
      dst := gen_random_uuid();
      INSERT INTO folder (id, name, parent_id, area) VALUES (dst, 'Handbücher', NULL, 'support');
    END IF;
    UPDATE dav_lock SET area = 'support' WHERE file_id IN (SELECT f.id FROM file f JOIN system_document s ON s.file_id = f.id WHERE f.folder_id = src.id);
    UPDATE file SET folder_id = dst, area = 'support', version = version + 1, updated_at = now()
     WHERE folder_id = src.id AND id IN (SELECT file_id FROM system_document);
  ELSE
    WITH RECURSIVE down AS (SELECT id FROM folder WHERE id = src.id UNION ALL SELECT f.id FROM folder f JOIN down ON f.parent_id = down.id)
      SELECT array_agg(id) INTO tree FROM down;
    IF dst IS NULL THEN
      -- derselbe Ordner, neuer Name und Bereich
      dst := src.id;
      UPDATE folder SET name = 'Handbücher' WHERE id = src.id;
    ELSE
      -- «Handbücher» gibt es in Support schon: Inhalt dorthin, gleichnamige Unterordner bekommen einen Zusatz
      FOR sub IN SELECT id, name FROM folder WHERE parent_id = src.id LOOP
        label := sub.name;
        n := 1;
        WHILE EXISTS (SELECT 1 FROM folder WHERE parent_id = dst AND lower(name) = lower(label)) LOOP
          n := n + 1;
          label := left(sub.name, 110) || ' (' || n || ')';
        END LOOP;
        UPDATE folder SET parent_id = dst, area = 'support', name = label WHERE id = sub.id;
      END LOOP;
      -- Punktdateien des Betriebssystems (.DS_Store) gehören zum alten Ordner und entfallen mit ihm
    END IF;
    UPDATE folder SET area = 'support' WHERE id = ANY(tree) AND (id <> src.id OR dst = src.id);
    UPDATE dav_hidden_file SET area = 'support' WHERE folder_id = ANY(tree);
    UPDATE dav_lock SET area = 'support' WHERE folder_id = ANY(tree) OR file_id IN (SELECT id FROM file WHERE folder_id = ANY(tree));
    UPDATE file SET area = 'support', folder_id = CASE WHEN folder_id = src.id THEN dst ELSE folder_id END, version = version + 1, updated_at = now()
     WHERE folder_id = ANY(tree);
    IF dst <> src.id THEN DELETE FROM folder WHERE id = src.id; END IF;
  END IF;

  UPDATE folder SET auto_key = 'handbooks' WHERE id = dst AND auto_key IS NULL;
  INSERT INTO audit_log (actor_name, entity, entity_id, action, summary)
    VALUES ('System', 'folder', dst::text, 'update', 'Ordner „CMX One“ heisst neu „Handbücher“ und liegt im Bereich Support');
END $$;
