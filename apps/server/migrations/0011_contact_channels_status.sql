-- Kontakte wie CMX One (Altversion): Status Pause/Stop/Kontakt-Verbot, Messenger und soziale Netzwerke,
-- Art bzw. Dienst je Kanal (Geschäftlich/Privat/Sonstige, WhatsApp …, LinkedIn …) aus Nachschlagetabellen.
ALTER TABLE contact DROP CONSTRAINT contact_status_check;
ALTER TABLE contact ADD CONSTRAINT contact_status_check CHECK (status IN ('active','inactive','pause','stop','blocked'));

ALTER TABLE communication_channel DROP CONSTRAINT communication_channel_type_check;
ALTER TABLE communication_channel ADD CONSTRAINT communication_channel_type_check
  CHECK (type IN ('email','phone','mobile','fax','website','messenger','social','other'));
-- Art (E-Mail/Telefon/Web) bzw. Dienst (Messenger/soziales Netzwerk) als Bezeichnung, wie in der Altversion gespeichert
ALTER TABLE communication_channel ADD COLUMN label text NOT NULL DEFAULT '';

ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status',
  'file.tag','project.group'));

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), d.type, d.label, lower(d.label), d.ord
FROM (VALUES
  ('contact.channelPurpose', 'Geschäftlich', 0), ('contact.channelPurpose', 'Privat', 1), ('contact.channelPurpose', 'Sonstige', 2),
  ('contact.messenger', 'WhatsApp', 0), ('contact.messenger', 'Signal', 1), ('contact.messenger', 'Telegram', 2),
  ('contact.messenger', 'Matrix', 3), ('contact.messenger', 'Skype', 4),
  ('contact.social', 'LinkedIn', 0), ('contact.social', 'X', 1), ('contact.social', 'Facebook', 2),
  ('contact.social', 'Instagram', 3), ('contact.social', 'Mastodon', 4)
) AS d(type, label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
