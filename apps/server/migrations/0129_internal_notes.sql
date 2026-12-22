-- Interne Notizen (22.12.2026, Regel 106): überall dieselbe Kachel. Einfache Notizfelder und interne Kommentare
-- ziehen verlustfrei in die Tabelle note um, mit Verfasser und Zeitpunkt.
ALTER TABLE note ADD COLUMN created_by uuid REFERENCES app_user(id) ON DELETE SET NULL;
-- bestehende Notizen: Zeitpunkt der Erfassung unbekannt (bleibt leer)
ALTER TABLE note ADD COLUMN created_at timestamptz;
ALTER TABLE note ALTER COLUMN created_at SET DEFAULT now();

ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN (
  'contact','article','receipt','server','instance','project','task','ticket','knowledge','appointment',
  'inventory','device','handover','agreement','meeting','display'));

CREATE OR REPLACE FUNCTION note_owner_table(owner_type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE owner_type
    WHEN 'contact' THEN 'contact' WHEN 'article' THEN 'article' WHEN 'receipt' THEN 'receipt'
    WHEN 'server' THEN 'server' WHEN 'instance' THEN 'instance' WHEN 'project' THEN 'project'
    WHEN 'task' THEN 'task' WHEN 'ticket' THEN 'ticket' WHEN 'knowledge' THEN 'knowledge_entry'
    WHEN 'appointment' THEN 'appointment' WHEN 'inventory' THEN 'inventory_item' WHEN 'device' THEN 'inventory_device'
    WHEN 'handover' THEN 'inventory_handover' WHEN 'agreement' THEN 'agreement' WHEN 'meeting' THEN 'video_meeting'
    WHEN 'display' THEN 'display_device' END
$$;

CREATE OR REPLACE FUNCTION note_owner_exists() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean := false; tbl text := note_owner_table(NEW.owner_type);
BEGIN
  IF tbl IS NOT NULL THEN EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1)', tbl) INTO ok USING NEW.owner_id; END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'Notiz verweist auf nicht vorhandenen Datensatz % %', NEW.owner_type, NEW.owner_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;

-- Endgültig löschen: Notizen mitentfernen (Projekt, Ticket, Artikel im Inventar, Übergabe und Wissen haben das schon)
CREATE FUNCTION purge_notes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM note WHERE owner_type = TG_ARGV[0] AND owner_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER task_purge_notes BEFORE DELETE ON task FOR EACH ROW EXECUTE FUNCTION purge_notes('task');
CREATE TRIGGER appointment_purge_notes BEFORE DELETE ON appointment FOR EACH ROW EXECUTE FUNCTION purge_notes('appointment');
CREATE TRIGGER device_purge_notes BEFORE DELETE ON inventory_device FOR EACH ROW EXECUTE FUNCTION purge_notes('device');
CREATE TRIGGER agreement_purge_notes BEFORE DELETE ON agreement FOR EACH ROW EXECUTE FUNCTION purge_notes('agreement');
CREATE TRIGGER instance_purge_notes BEFORE DELETE ON instance FOR EACH ROW EXECUTE FUNCTION purge_notes('instance');
CREATE TRIGGER meeting_purge_notes BEFORE DELETE ON video_meeting FOR EACH ROW EXECUTE FUNCTION purge_notes('meeting');
CREATE TRIGGER display_purge_notes BEFORE DELETE ON display_device FOR EACH ROW EXECUTE FUNCTION purge_notes('display');

/*
 * Alte Notizfelder und interne Kommentare in Notizen umziehen. Läuft hier einmal und nach jedem Import einer
 * Datensicherung (System → Daten), damit auch ältere ZIP-Dateien ihre Texte mitbringen. Mehrfach ausführbar.
 * Kommentare bleiben als gelöscht markierte Zeilen in record_comment stehen (nichts geht verloren).
 */
CREATE FUNCTION move_legacy_notes() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer := 0; k integer; src record; zone constant text := 'Europe/Zurich';
BEGIN
  -- Kommentare an Aufgaben und Projekten sowie interne an Tickets; Einträge vom System (ohne Verfasser) bleiben im Verlauf
  CREATE TEMP TABLE legacy_comment ON COMMIT DROP AS
    SELECT c.* FROM record_comment c
     WHERE c.deleted_at IS NULL
       AND (c.entity IN ('task','project') OR (c.entity = 'ticket' AND c.visibility = 'internal' AND c.author_user_id IS NOT NULL))
       AND CASE c.entity WHEN 'task' THEN EXISTS (SELECT 1 FROM task x WHERE x.id = c.entity_id)
                         WHEN 'project' THEN EXISTS (SELECT 1 FROM project x WHERE x.id = c.entity_id)
                         ELSE EXISTS (SELECT 1 FROM ticket x WHERE x.id = c.entity_id) END;
  INSERT INTO note (id, owner_type, owner_id, subject_id, noted_on, noted_at, text, position, created_by, created_at)
    SELECT c.id, c.entity, c.entity_id, NULL, (c.created_at AT TIME ZONE zone)::date, date_trunc('minute', (c.created_at AT TIME ZONE zone)::time), c.text,
           coalesce((SELECT max(position) + 1 FROM note o WHERE o.owner_type = c.entity AND o.owner_id = c.entity_id), 0)
             + row_number() OVER (PARTITION BY c.entity, c.entity_id ORDER BY c.created_at DESC, c.id)::int - 1,
           c.author_user_id, c.created_at
      FROM legacy_comment c
    ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE record_comment r SET deleted_at = now() FROM legacy_comment c WHERE r.id = c.id AND EXISTS (SELECT 1 FROM note o WHERE o.id = r.id);
  DROP TABLE legacy_comment;

  -- Einfache Notizfelder: je Datensatz eine Notiz mit dem Datum der letzten Änderung (Verfasser ist nicht bekannt)
  FOR src IN SELECT * FROM (VALUES
      ('server', 'server', 'notes', 'updated_at', 'NULL::uuid'),
      ('instance', 'instance', 'notes', 'updated_at', 'NULL::uuid'),
      ('inventory', 'inventory_item', 'notes', 'updated_at', 'NULL::uuid'),
      ('agreement', 'agreement', 'note', 'updated_at', 'NULL::uuid'),
      ('meeting', 'video_meeting', 'note', 'coalesce(started_at, updated_at)', 'CASE WHEN t.note LIKE ''%Transkript der Aufnahme%'' THEN NULL ELSE t.owner_user_id END')
    ) AS v(owner_type, tbl, col, at, author) LOOP
    EXECUTE format($q$
      WITH moved AS (
        INSERT INTO note (id, owner_type, owner_id, subject_id, noted_on, noted_at, text, position, created_by, created_at)
        SELECT gen_random_uuid(), %1$L, t.id, NULL, (%4$s AT TIME ZONE %6$L)::date, date_trunc('minute', (%4$s AT TIME ZONE %6$L)::time), t.%3$I,
               coalesce((SELECT max(position) + 1 FROM note o WHERE o.owner_type = %1$L AND o.owner_id = t.id), 0), %5$s, NULL
          FROM %2$I t
         -- Merkmal des eigenen Servers (OWN_SERVER_NOTE) ist keine Notiz
         WHERE btrim(t.%3$I, E' \t\r\n') <> '' AND NOT (%1$L = 'server' AND t.%3$I = 'CMX-One-Server dieser Installation')
        RETURNING owner_id)
      UPDATE %2$I t SET %3$I = '' FROM moved m WHERE t.id = m.owner_id$q$, src.owner_type, src.tbl, src.col, src.at, src.author, zone);
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END LOOP;
  RETURN n;
END $$;
SELECT move_legacy_notes();
