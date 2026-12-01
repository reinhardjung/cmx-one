-- Altversion „Status je Bereich“ (CMX Projects): Projekt-, Aufgaben- und Ticketstatus konfigurierbar.
-- Jeder Status gehört zu einer festen Grundbedeutung (category); die bisherigen Status sind die Startwerte.
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','project.group','project.status','project.taskStatus','project.ticketStatus'));
ALTER TABLE lookup_value ADD COLUMN category text;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_status_category CHECK (
  (type = 'project.status' AND category IN ('planned','in_progress','done','on_hold'))
  OR (type = 'project.taskStatus' AND category IN ('open','in_progress','done'))
  OR (type = 'project.ticketStatus' AND category IN ('open','in_progress','waiting','closed'))
  OR (type NOT IN ('project.status','project.taskStatus','project.ticketStatus') AND category IS NULL));

INSERT INTO lookup_value (id, type, label, normalized, sort_order, category)
SELECT gen_random_uuid(), d.type, d.label, lower(d.label), d.ord, d.cat
FROM (VALUES
  ('project.status', 'Geplant', 0, 'planned'), ('project.status', 'In Arbeit', 1, 'in_progress'), ('project.status', 'Abgeschlossen', 2, 'done'), ('project.status', 'Pausiert', 3, 'on_hold'),
  ('project.taskStatus', 'Offen', 0, 'open'), ('project.taskStatus', 'In Arbeit', 1, 'in_progress'), ('project.taskStatus', 'Abgeschlossen', 2, 'done'),
  ('project.ticketStatus', 'Offen', 0, 'open'), ('project.ticketStatus', 'In Bearbeitung', 1, 'in_progress'), ('project.ticketStatus', 'Wartet', 2, 'waiting'), ('project.ticketStatus', 'Abgeschlossen', 3, 'closed')
) AS d(type, label, ord, cat)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

ALTER TABLE project ADD COLUMN status_id uuid REFERENCES lookup_value(id);
ALTER TABLE task ADD COLUMN status_id uuid REFERENCES lookup_value(id);
ALTER TABLE ticket ADD COLUMN status_id uuid REFERENCES lookup_value(id);
UPDATE project p SET status_id = (SELECT l.id FROM lookup_value l WHERE l.type = 'project.status' AND l.category = p.status ORDER BY l.sort_order LIMIT 1);
UPDATE task t SET status_id = (SELECT l.id FROM lookup_value l WHERE l.type = 'project.taskStatus' AND l.category = t.status ORDER BY l.sort_order LIMIT 1);
UPDATE ticket t SET status_id = (SELECT l.id FROM lookup_value l WHERE l.type = 'project.ticketStatus' AND l.category = t.status ORDER BY l.sort_order LIMIT 1);
CREATE INDEX project_status_id_idx ON project (status_id);
CREATE INDEX task_status_id_idx ON task (status_id);
CREATE INDEX ticket_status_id_idx ON ticket (status_id);
