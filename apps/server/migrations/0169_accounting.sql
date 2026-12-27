-- Übergabe an das Buchhaltungsprogramm (Reiny 27.12.2026, Regel 135): Banana, Abacus oder bexio.
-- Ohne Zeile gilt «kein Programm»; es braucht darum keine Vorgabe.
CREATE TABLE accounting_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  program text CHECK (program IN ('banana', 'abacus', 'bexio')),
  receivables text NOT NULL DEFAULT '',
  payables text NOT NULL DEFAULT '',
  revenue text NOT NULL DEFAULT '',
  expense text NOT NULL DEFAULT '',
  -- Firma in bexio, zu der die übergebenen Belege und Kontakte gehören; bleibt beim Trennen der Verbindung stehen
  bexio_company_id text,
  version int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE accounting_vat_code (
  rate numeric(5, 2) PRIMARY KEY,
  sales text NOT NULL DEFAULT '',
  purchase text NOT NULL DEFAULT ''
);
CREATE TABLE accounting_bank_account (
  bank_account_id uuid PRIMARY KEY REFERENCES bank_account (id) ON DELETE CASCADE,
  account text NOT NULL
);

-- Welcher Beleg an welches Programm übergeben ist, mit dem Stand von damals
CREATE TABLE accounting_transfer (
  program text NOT NULL CHECK (program IN ('banana', 'abacus', 'bexio')),
  receipt_id uuid NOT NULL REFERENCES receipt (id) ON DELETE CASCADE,
  gross numeric(14, 2) NOT NULL,
  booked_on date NOT NULL,
  -- Nummer in Abacus oder Schlüssel in bexio
  external_id text,
  -- bexio: angekündigt, Antwort noch nicht da; der nächste Lauf sucht den Beleg zuerst dort
  pending boolean NOT NULL DEFAULT false,
  transferred_by uuid REFERENCES app_user (id) ON DELETE SET NULL,
  transferred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (program, receipt_id)
);
CREATE UNIQUE INDEX accounting_transfer_external ON accounting_transfer (program, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX accounting_transfer_receipt ON accounting_transfer (receipt_id);
CREATE TABLE accounting_payment_transfer (
  transaction_id uuid PRIMARY KEY REFERENCES payment_transaction (id) ON DELETE CASCADE,
  transferred_at timestamptz NOT NULL DEFAULT now()
);
-- Kunde oder Lieferant im Buchhaltungsprogramm: Nummer in Abacus, Schlüssel in bexio
CREATE TABLE accounting_partner (
  program text NOT NULL CHECK (program IN ('abacus', 'bexio')),
  contact_id uuid NOT NULL REFERENCES contact (id) ON DELETE CASCADE,
  external_id text NOT NULL,
  PRIMARY KEY (program, contact_id)
);
CREATE INDEX accounting_partner_contact ON accounting_partner (contact_id);

-- Zugang zu bexio, gehört zur Installation (nicht im Datenexport). Geheimnisse mit dem Instanzschlüssel verschlüsselt, nie ausgeliefert.
CREATE TABLE accounting_bexio (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  client_id text NOT NULL DEFAULT '',
  client_secret bytea,
  refresh_token bytea,
  access_token bytea,
  access_until timestamptz,
  company text
);
INSERT INTO accounting_bexio (id) VALUES (1);
-- laufende Anmeldung bei bexio: einmal gültig, an Browser und Person gebunden
CREATE TABLE accounting_bexio_login (
  state_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
