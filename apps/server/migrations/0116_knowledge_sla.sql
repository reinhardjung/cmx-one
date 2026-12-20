-- Wissen und SLAs (Reiny 20.12.2026).
-- Wissen: Textbausteine und Anleitungen in einer Liste (Bereich Tickets); „Für Kunden sichtbar“ zeigt einen Eintrag
-- auf der öffentlichen Hilfeseite help.<Domain>. SLAs: Service-Level als Nachschlagetabelle (Tickets) mit Reaktions-
-- und Lösungszeit je Priorität, gewählt am Abo-Artikel; das Ticket übernimmt die Zeiten aus dem laufenden Abo seines
-- Kontakts (bzw. dessen Organisation, strengste Stufe) und meldet 75 % und Überschreitung genau einmal.
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color','article.shipping',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','file.documentType','project.group','project.status','project.taskStatus','project.ticketStatus',
  'instance.type','server.provider','server.os','time.hourlyRate','ticket.group','ticket.slaLevel','ticket.knowledgeCategory'));

-- ---------------------------------------------------------------- SLAs
-- Zeiten je Service-Level und Priorität (Minuten)
CREATE TABLE ticket_sla_time (
  level_id         uuid NOT NULL REFERENCES lookup_value(id) ON DELETE CASCADE ON UPDATE CASCADE,
  priority         text NOT NULL CHECK (priority IN ('low','normal','high','urgent')),
  response_minutes int  NOT NULL CHECK (response_minutes BETWEEN 1 AND 525600),
  resolve_minutes  int  NOT NULL CHECK (resolve_minutes BETWEEN 1 AND 525600),
  PRIMARY KEY (level_id, priority),
  CHECK (resolve_minutes >= response_minutes)
);

-- Vorgabe: eine Stufe „Standard“ (dringend 1/8 Std., hoch 4/24 Std., normal 8/72 Std., niedrig 24/168 Std.)
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
VALUES (gen_random_uuid(), 'ticket.slaLevel', 'Standard', 'standard', 0)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
INSERT INTO ticket_sla_time (level_id, priority, response_minutes, resolve_minutes)
SELECT l.id, d.p, d.r, d.s FROM lookup_value l, (VALUES ('urgent', 60, 480), ('high', 240, 1440), ('normal', 480, 4320), ('low', 1440, 10080)) AS d(p, r, s)
 WHERE l.type = 'ticket.slaLevel' AND l.normalized = 'standard'
ON CONFLICT DO NOTHING;

-- Service-Level am Abo-Artikel
ALTER TABLE article ADD COLUMN sla_level_id uuid REFERENCES lookup_value(id) ON DELETE SET NULL;

-- Ticket: Stufe und Zeiten bei Eröffnung bzw. Wechsel von Kontakt oder Priorität übernommen (Schnappschuss);
-- sla_basis = „Kontakt|Priorität“, auf dem die Übernahme beruht; Meldungen genau einmal je Frist und Art
ALTER TABLE ticket
  ADD COLUMN sla_level_id uuid REFERENCES lookup_value(id) ON DELETE SET NULL,
  ADD COLUMN sla_response_minutes int CHECK (sla_response_minutes IS NULL OR sla_response_minutes > 0),
  ADD COLUMN sla_resolve_minutes int CHECK (sla_resolve_minutes IS NULL OR sla_resolve_minutes > 0),
  ADD COLUMN sla_basis text,
  ADD COLUMN sla_response_warned boolean NOT NULL DEFAULT false,
  ADD COLUMN sla_response_breached boolean NOT NULL DEFAULT false,
  ADD COLUMN sla_resolve_warned boolean NOT NULL DEFAULT false,
  ADD COLUMN sla_resolve_breached boolean NOT NULL DEFAULT false;
CREATE INDEX ticket_sla_open_idx ON ticket (sla_level_id) WHERE sla_level_id IS NOT NULL AND deleted_at IS NULL AND status <> 'closed';

-- Mitteilungen: Art (für die Signale „SLA-Frist“) und Bezug
ALTER TABLE notification ADD COLUMN kind text CHECK (kind IS NULL OR kind IN ('sla'));
ALTER TABLE notification ADD COLUMN ref_ticket_id uuid REFERENCES ticket(id) ON DELETE CASCADE;
CREATE INDEX notification_kind_idx ON notification (user_id, created_at) WHERE kind IS NOT NULL;

-- ---------------------------------------------------------------- Wissen
CREATE TABLE knowledge_entry (
  id uuid PRIMARY KEY,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  body text NOT NULL DEFAULT '',
  category_id uuid REFERENCES lookup_value(id) ON DELETE SET NULL,
  keywords text NOT NULL DEFAULT '' CHECK (length(keywords) <= 500),
  public boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE INDEX knowledge_public_idx ON knowledge_entry (updated_at DESC) WHERE public AND deleted_at IS NULL AND NOT archived;

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'ticket.knowledgeCategory', d.label, lower(d.label), d.ord
FROM (VALUES ('E-Mail', 0), ('Geräte', 1), ('Konto und Zugang', 2), ('Allgemein', 3)) AS d(label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

-- Bilder und Dateien am Wissenseintrag
CREATE OR REPLACE FUNCTION file_link_target_exists() RETURNS trigger LANGUAGE plpgsql AS $$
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
    WHEN 'server'    THEN SELECT EXISTS (SELECT 1 FROM server WHERE id = NEW.entity_id) INTO ok;
    WHEN 'knowledge' THEN SELECT EXISTS (SELECT 1 FROM knowledge_entry WHERE id = NEW.entity_id) INTO ok;
    ELSE ok := false;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'Dateibezug verweist auf nicht vorhandenen Datensatz % %', NEW.entity_type, NEW.entity_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE file_link DROP CONSTRAINT IF EXISTS file_link_entity_type_check;
ALTER TABLE file_link ADD CONSTRAINT file_link_entity_type_check CHECK (entity_type IN ('contact','article','receipt','project','ticket','inventory','handover','server','knowledge'));
CREATE TRIGGER knowledge_purge_refs BEFORE DELETE ON knowledge_entry FOR EACH ROW EXECUTE FUNCTION purge_polymorphic_refs('knowledge');
