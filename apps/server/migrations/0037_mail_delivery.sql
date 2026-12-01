-- Altversion „Beleg per E-Mail versenden“ (3.5): persönliche SMTP-Einstellungen, bestätigte Versandaufträge mit
-- eingefrorenem PDF und Anhängen, wiederkehrender Versand (Versandplan) und Versandhistorie.
-- Ein Versand erzeugt keine neuen Belege, Nummern oder Forderungen.

-- Persönliche SMTP-Einstellungen; Passwort mit dem Benutzerschlüssel verschlüsselt (nie zurückgegeben)
CREATE TABLE mail_settings (
  user_id uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  smtp_host text NOT NULL DEFAULT '' CHECK (length(smtp_host) <= 255),
  smtp_port int NOT NULL DEFAULT 587 CHECK (smtp_port BETWEEN 1 AND 65535),
  smtp_tls text NOT NULL DEFAULT 'starttls' CHECK (smtp_tls IN ('starttls','smtps')),
  from_address text NOT NULL DEFAULT '' CHECK (length(from_address) <= 255),
  from_name text NOT NULL DEFAULT '' CHECK (length(from_name) <= 255),
  smtp_user text NOT NULL DEFAULT '' CHECK (length(smtp_user) <= 255),
  smtp_password bytea,
  timezone text NOT NULL CHECK (length(timezone) BETWEEN 1 AND 100),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Versandplan: genau dieses PDF wiederholt an genau diesen Empfänger (eine Regel je Benutzer und Beleg)
CREATE TABLE receipt_delivery_rule (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  receipt_id uuid NOT NULL REFERENCES receipt(id) ON DELETE CASCADE,
  receipt_version int NOT NULL CHECK (receipt_version > 0),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  frequency text NOT NULL CHECK (frequency IN ('never','daily','weekly','monthly','quarterly','yearly')),
  start_date date NOT NULL,
  end_date date,
  send_time time NOT NULL,
  timezone text NOT NULL,
  recipient text NOT NULL CHECK (length(recipient) BETWEEN 3 AND 254),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 500),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  settings_version int NOT NULL CHECK (settings_version > 0),
  pdf_name text NOT NULL,
  pdf_bytes bytea NOT NULL,
  pdf_sha256 char(64) NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  next_at timestamptz,
  last_at timestamptz,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','paused','finished','blocked')),
  last_error text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, receipt_id),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX receipt_delivery_rule_due ON receipt_delivery_rule (next_at) WHERE state = 'active';

-- Versandauftrag: pending → leased → sending → accepted | failed | unknown | cancelled
CREATE TABLE receipt_delivery (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  receipt_id uuid NOT NULL REFERENCES receipt(id) ON DELETE CASCADE,
  receipt_version int NOT NULL CHECK (receipt_version > 0),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 8 AND 100),
  fingerprint char(64) NOT NULL,
  rule_id uuid REFERENCES receipt_delivery_rule(id) ON DELETE SET NULL,
  settings_version int NOT NULL CHECK (settings_version > 0),
  recipient text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  pdf_name text NOT NULL,
  pdf_bytes bytea NOT NULL,
  pdf_sha256 char(64) NOT NULL,
  message_id text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','sending','accepted','failed','unknown','cancelled')),
  scheduled_at timestamptz,
  available_at timestamptz NOT NULL,
  lease_token uuid,
  lease_until timestamptz,
  attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  last_error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  UNIQUE (user_id, request_id)
);
CREATE INDEX receipt_delivery_due ON receipt_delivery (available_at) WHERE state = 'pending';
CREATE INDEX receipt_delivery_receipt ON receipt_delivery (receipt_id, created_at DESC);

-- Zusätzliche Anhänge (höchstens zehn, zusammen 8 MiB) – beim Auftrag bzw. Plan eingefroren
CREATE TABLE receipt_delivery_attachment (
  delivery_id uuid REFERENCES receipt_delivery(id) ON DELETE CASCADE,
  rule_id uuid REFERENCES receipt_delivery_rule(id) ON DELETE CASCADE,
  position int NOT NULL CHECK (position BETWEEN 0 AND 9),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  mime text NOT NULL CHECK (length(mime) BETWEEN 3 AND 100),
  bytes bytea NOT NULL,
  sha256 char(64) NOT NULL,
  CHECK ((delivery_id IS NULL) <> (rule_id IS NULL))
);
CREATE UNIQUE INDEX receipt_delivery_attachment_delivery ON receipt_delivery_attachment (delivery_id, position) WHERE delivery_id IS NOT NULL;
CREATE UNIQUE INDEX receipt_delivery_attachment_rule ON receipt_delivery_attachment (rule_id, position) WHERE rule_id IS NOT NULL;
