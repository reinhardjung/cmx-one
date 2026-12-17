-- Notizen am Server (17.12.2026): Kachel „Notizen“ im Server-Editor wie bei Kontakten; Aktionen am Server
-- (Reparaturen, Doctor, WAF, Container) legt CMX dort automatisch als Notiz ab.
ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN ('contact','article','receipt','server'));

CREATE OR REPLACE FUNCTION note_owner_exists() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  IF NEW.owner_type = 'contact' THEN SELECT EXISTS (SELECT 1 FROM contact WHERE id = NEW.owner_id) INTO ok;
  ELSIF NEW.owner_type = 'article' THEN SELECT EXISTS (SELECT 1 FROM article WHERE id = NEW.owner_id) INTO ok;
  ELSIF NEW.owner_type = 'receipt' THEN SELECT EXISTS (SELECT 1 FROM receipt WHERE id = NEW.owner_id) INTO ok;
  ELSIF NEW.owner_type = 'server' THEN SELECT EXISTS (SELECT 1 FROM server WHERE id = NEW.owner_id) INTO ok;
  ELSE ok := false;
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'Notiz verweist auf nicht vorhandenen Datensatz % %', NEW.owner_type, NEW.owner_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS server_purge_notes ON server;
CREATE FUNCTION server_purge_notes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM note WHERE owner_type = 'server' AND owner_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER server_purge_notes BEFORE DELETE ON server FOR EACH ROW EXECUTE FUNCTION server_purge_notes();
