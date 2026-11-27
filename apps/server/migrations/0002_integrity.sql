-- =====================================================================================
-- 0002_integrity – Sortierung, Audit-Unveränderlichkeit, Integrität polymorpher Bezüge, Systemvorgaben
-- =====================================================================================

-- Sortierung wie in der UI: deutsch (Schweiz), Zahlen numerisch („INV-2“ vor „INV-10“)
CREATE COLLATION IF NOT EXISTS cmx_sort (provider = icu, locale = 'de-CH-u-kn');

-- Audit-Protokoll ist append-only: UPDATE/DELETE werden unabhängig von DB-Rollen abgewiesen
CREATE FUNCTION audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log ist unveränderlich' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- Notizen: polymorpher Besitzer muss existieren
CREATE FUNCTION note_owner_exists() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  IF NEW.owner_type = 'contact' THEN SELECT EXISTS (SELECT 1 FROM contact WHERE id = NEW.owner_id) INTO ok;
  ELSIF NEW.owner_type = 'article' THEN SELECT EXISTS (SELECT 1 FROM article WHERE id = NEW.owner_id) INTO ok;
  ELSIF NEW.owner_type = 'receipt' THEN SELECT EXISTS (SELECT 1 FROM receipt WHERE id = NEW.owner_id) INTO ok;
  ELSE ok := false;
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'Notiz verweist auf nicht vorhandenen Datensatz % %', NEW.owner_type, NEW.owner_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER note_owner_check BEFORE INSERT OR UPDATE OF owner_type, owner_id ON note FOR EACH ROW EXECUTE FUNCTION note_owner_exists();

-- Dateibezüge: Zieldatensatz muss existieren
CREATE FUNCTION file_link_target_exists() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  CASE NEW.entity_type
    WHEN 'contact'   THEN SELECT EXISTS (SELECT 1 FROM contact WHERE id = NEW.entity_id) INTO ok;
    WHEN 'article'   THEN SELECT EXISTS (SELECT 1 FROM article WHERE id = NEW.entity_id) INTO ok;
    WHEN 'receipt'   THEN SELECT EXISTS (SELECT 1 FROM receipt WHERE id = NEW.entity_id) INTO ok;
    WHEN 'project'   THEN SELECT EXISTS (SELECT 1 FROM project WHERE id = NEW.entity_id) INTO ok;
    WHEN 'ticket'    THEN SELECT EXISTS (SELECT 1 FROM ticket WHERE id = NEW.entity_id) INTO ok;
    WHEN 'inventory' THEN SELECT EXISTS (SELECT 1 FROM inventory_item WHERE id = NEW.entity_id) INTO ok;
    WHEN 'handover'  THEN SELECT EXISTS (SELECT 1 FROM inventory_handover WHERE id = NEW.entity_id) INTO ok;
    ELSE ok := false;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'Dateibezug verweist auf nicht vorhandenen Datensatz % %', NEW.entity_type, NEW.entity_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER file_link_target_check BEFORE INSERT OR UPDATE ON file_link FOR EACH ROW EXECUTE FUNCTION file_link_target_exists();

-- Zusatzfeldwerte: Datensatz muss zum Modul der Felddefinition passen
CREATE FUNCTION custom_field_value_target_exists() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m text; ok boolean;
BEGIN
  SELECT module INTO m FROM custom_field_definition WHERE id = NEW.field_id;
  IF m = 'contacts' THEN SELECT EXISTS (SELECT 1 FROM contact WHERE id = NEW.record_id) INTO ok;
  ELSIF m = 'articles' THEN SELECT EXISTS (SELECT 1 FROM article WHERE id = NEW.record_id) INTO ok;
  ELSE ok := false;
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'Zusatzfeldwert verweist auf nicht vorhandenen Datensatz' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER custom_field_value_target_check BEFORE INSERT OR UPDATE ON custom_field_value FOR EACH ROW EXECUTE FUNCTION custom_field_value_target_exists();

-- Endgültiges Löschen (Papierkorb leeren): abhängige polymorphe Zeilen mitentfernen
CREATE FUNCTION purge_polymorphic_refs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM note WHERE owner_type = TG_ARGV[0] AND owner_id = OLD.id;
  DELETE FROM file_link WHERE entity_type = TG_ARGV[0] AND entity_id = OLD.id;
  DELETE FROM custom_field_value WHERE record_id = OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER contact_purge_refs BEFORE DELETE ON contact FOR EACH ROW EXECUTE FUNCTION purge_polymorphic_refs('contact');
CREATE TRIGGER article_purge_refs BEFORE DELETE ON article FOR EACH ROW EXECUTE FUNCTION purge_polymorphic_refs('article');
CREATE TRIGGER receipt_purge_refs BEFORE DELETE ON receipt FOR EACH ROW EXECUTE FUNCTION purge_polymorphic_refs('receipt');
CREATE TRIGGER project_purge_refs BEFORE DELETE ON project FOR EACH ROW EXECUTE FUNCTION purge_polymorphic_refs('project');
CREATE TRIGGER ticket_purge_refs BEFORE DELETE ON ticket FOR EACH ROW EXECUTE FUNCTION purge_polymorphic_refs('ticket');
CREATE TRIGGER inventory_purge_refs BEFORE DELETE ON inventory_item FOR EACH ROW EXECUTE FUNCTION purge_polymorphic_refs('inventory');
CREATE TRIGGER handover_purge_refs BEFORE DELETE ON inventory_handover FOR EACH ROW EXECUTE FUNCTION purge_polymorphic_refs('handover');

-- Zusätzliche Indizes für Listen und Bezüge
CREATE INDEX contact_org_idx ON contact(organization_id) WHERE organization_id IS NOT NULL;
CREATE INDEX receipt_contact_idx ON receipt(contact_id);
CREATE INDEX task_project_idx ON task(project_id);
CREATE INDEX ticket_project_idx ON ticket(project_id);
CREATE INDEX instance_server_idx ON instance(server_id);
CREATE INDEX inventory_item_device_idx ON inventory_item(device_id) WHERE device_id IS NOT NULL;
CREATE INDEX payment_transaction_receipt_idx ON payment_transaction(receipt_id);
CREATE INDEX notification_user_idx ON notification(user_id, created_at DESC);

-- Systemvorgaben (keine Kundendaten)
INSERT INTO system_setting (key, value) VALUES
  ('date_format', 'dd.MM.yyyy'),
  ('default_currency', 'CHF'),
  ('storage_quota_bytes', '107374182400');
ALTER TABLE system_setting ADD CONSTRAINT system_setting_date_format CHECK (key <> 'date_format' OR value IN ('dd.MM.yyyy','dd.MM.yy','yyyy-MM-dd'));
ALTER TABLE system_setting ADD CONSTRAINT system_setting_currency CHECK (key <> 'default_currency' OR value ~ '^[A-Z]{3}$');

INSERT INTO default_country (code, name, currency, sort_order) VALUES
  ('CH', 'Schweiz', 'CHF', 0),
  ('LI', 'Liechtenstein', 'CHF', 1),
  ('DE', 'Deutschland', 'EUR', 2),
  ('AT', 'Österreich', 'EUR', 3),
  ('EE', 'Estland', 'EUR', 4),
  ('FR', 'Frankreich', 'EUR', 5),
  ('IT', 'Italien', 'EUR', 6);

-- O5: Vorgabewert des Inventarstatus
INSERT INTO lookup_value (id, type, label, normalized, sort_order) VALUES
  ('6f1a3c2e-0d4b-4f6a-9a51-3d0c1e2b7a01', 'inventory.status', 'Verfügbar', 'verfügbar', 0);
