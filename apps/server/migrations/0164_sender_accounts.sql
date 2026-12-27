-- E-Mail-Absender (27.12.2026, Reiny, Regel 146): Konten für Berichte, Alarme, Online-Shop und Newsletter.
-- Ohne Eintrag bleibt alles wie bisher: Standard ist das persönliche Postfach der Administration.
CREATE TABLE sender_account (
  id uuid PRIMARY KEY,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 255),
  from_address text NOT NULL CHECK (length(from_address) BETWEEN 3 AND 254),
  from_name text NOT NULL DEFAULT '' CHECK (length(from_name) <= 255),
  smtp_host text NOT NULL CHECK (length(smtp_host) BETWEEN 1 AND 253),
  smtp_port int NOT NULL CHECK (smtp_port BETWEEN 1 AND 65535),
  smtp_tls text NOT NULL CHECK (smtp_tls IN ('starttls', 'smtps')),
  smtp_user text NOT NULL DEFAULT '' CHECK (length(smtp_user) <= 255),
  -- verschlüsselt mit dem gemeinsamen Schlüssel der Installation
  smtp_password bytea,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sender_account_label_idx ON sender_account (lower(label));

CREATE TABLE sender_choice (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  standard_id uuid REFERENCES sender_account(id),
  reports_id uuid REFERENCES sender_account(id),
  alarms_id uuid REFERENCES sender_account(id),
  shop_id uuid REFERENCES sender_account(id),
  newsletter_id uuid REFERENCES sender_account(id),
  -- Absender, der in Listmonk stand, bevor hier ein Konto gewählt wurde
  newsletter_from_before text NOT NULL DEFAULT '',
  version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sender_choice (id) VALUES (1);

-- Rechnungen des Online-Shops gehen vom Konto des Shops aus; leer = persönliches Postfach (user_id)
ALTER TABLE receipt_delivery ADD COLUMN sender_account_id uuid;
