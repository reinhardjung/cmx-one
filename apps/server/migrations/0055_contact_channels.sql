-- G11: Organisationen erhalten eigene allgemeine Kontaktdaten (Haupttelefon, allgemeine E-Mail, Website …) unter
-- „Kommunikation“, oberhalb der Ansprechpartner. Sie gehören dem Kontakt selbst, nicht einem Ansprechpartner.
CREATE TABLE contact_channel (
  id          uuid PRIMARY KEY,
  contact_id  uuid NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  position    int  NOT NULL,
  type        text NOT NULL CHECK (type IN ('email','phone','mobile','fax','website','messenger','social','other')),
  value       text NOT NULL,
  is_default  boolean NOT NULL DEFAULT false,
  label       text NOT NULL DEFAULT ''
);
CREATE INDEX contact_channel_contact ON contact_channel(contact_id);
CREATE INDEX contact_channel_email ON contact_channel(lower(btrim(value))) WHERE type = 'email';
