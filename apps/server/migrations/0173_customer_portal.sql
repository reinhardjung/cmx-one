-- Kundenportal (Reiny 28.12.2026, Regel 152): Zugang je E-Mail-Adresse am Kontakt, Anmeldung nur mit Link per E-Mail.
-- Anmeldung und Sitzung gehören zur Adresse, nicht zu einem Kontakt: Welche Kunden sie sehen darf, steht immer nur am
-- Kanal und wird bei jedem Aufruf neu geprüft. Bewusst ohne IP-Adresse.
ALTER TABLE contact_channel ADD COLUMN portal boolean NOT NULL DEFAULT false;
ALTER TABLE communication_channel ADD COLUMN portal boolean NOT NULL DEFAULT false;
CREATE INDEX contact_channel_portal ON contact_channel (lower(btrim(value))) WHERE portal;
CREATE INDEX communication_channel_portal ON communication_channel (lower(btrim(value))) WHERE portal;

-- gespeichert ist nur der SHA-256 von Link und Cookie
CREATE TABLE portal_token (
  hash bytea PRIMARY KEY,
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX portal_token_email ON portal_token (email);
CREATE TABLE portal_session (
  hash bytea PRIMARY KEY,
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX portal_session_email ON portal_session (email);
