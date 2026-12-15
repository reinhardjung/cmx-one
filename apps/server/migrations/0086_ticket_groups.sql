-- Tickets: eigene Nachschlagetabellen (Entscheid 15.12.2026) mit Ticketgruppen. Vorgaben: System (automatisch erstellte
-- Tickets aus Beszel, Wazuh, PatchMon …), Mitarbeiter, Support (Kundenanfragen, z. B. per E-Mail).
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','file.documentType','project.group','project.status','project.taskStatus','project.ticketStatus',
  'instance.type','server.provider','server.os','time.hourlyRate','ticket.group'));

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'ticket.group', d.label, lower(d.label), d.ord
FROM (VALUES ('System', 0), ('Mitarbeiter', 1), ('Support', 2)) AS d(label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

ALTER TABLE ticket ADD COLUMN group_id uuid REFERENCES lookup_value(id) ON DELETE SET NULL;
CREATE INDEX ticket_group_idx ON ticket (group_id);

-- bestehende Tickets einordnen: Systemtickets → System, aus E-Mails → Support
UPDATE ticket SET group_id = (SELECT id FROM lookup_value WHERE type = 'ticket.group' AND normalized = 'system')
 WHERE group_id IS NULL AND subject LIKE '[System]%';
