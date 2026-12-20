-- Online-Shop direkt in CMX One (Reiny 20.12.2026): shop.<Domain> läuft auf dem CMX-Server, verkauft werden nur
-- Artikel (Varianten mit „Online-Shop“). Bestellen erst nach Registrierung mit E-Mail-Bestätigung; aus der Bestellung
-- entsteht eine Rechnung, die CMX automatisch versendet. Zahlung per Rechnung (QR) oder Payrexx.

-- Versand je Artikel: digital = kein Versand; sonst Versandart (Nachschlagetabelle „Versandarten“) und Versandkosten
ALTER TABLE article ADD COLUMN digital boolean NOT NULL DEFAULT false;
ALTER TABLE article ADD COLUMN shipping_method_id uuid REFERENCES lookup_value(id) ON DELETE SET NULL;
ALTER TABLE article ADD COLUMN shipping_cost numeric(12,2) CHECK (shipping_cost IS NULL OR shipping_cost >= 0);

ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color','article.shipping',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','file.documentType','project.group','project.status','project.taskStatus','project.ticketStatus',
  'instance.type','server.provider','server.os','time.hourlyRate','ticket.group'));

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'article.shipping', d.label, lower(d.label), d.ord
FROM (VALUES ('Post', 0), ('DPD', 1)) AS d(label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

-- Einstellungen (eine Zeile): freigeschaltet, wer die Rechnungen versendet, Zahlungsfrist, Payrexx-API-Schlüssel (verschlüsselt)
CREATE TABLE shop_settings (
  id int PRIMARY KEY CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  sender_user_id uuid REFERENCES app_user(id) ON DELETE SET NULL,
  payment_days int NOT NULL DEFAULT 30 CHECK (payment_days BETWEEN 0 AND 120),
  payrexx_secret bytea,
  version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id) ON DELETE SET NULL
);
INSERT INTO shop_settings (id) VALUES (1);

-- Kunden des Shops: Registrierung (Angaben bis zur Bestätigung), danach verknüpft mit Kontakt (Person) und Firma
CREATE TABLE shop_customer (
  id uuid PRIMARY KEY,
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  company text NOT NULL CHECK (length(company) BETWEEN 1 AND 200),
  first_name text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 100),
  last_name text NOT NULL CHECK (length(last_name) BETWEEN 1 AND 100),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 50),
  street text NOT NULL CHECK (length(street) BETWEEN 1 AND 200),
  zip text NOT NULL CHECK (length(zip) BETWEEN 1 AND 20),
  city text NOT NULL CHECK (length(city) BETWEEN 1 AND 100),
  country char(2) NOT NULL,
  vat_number text NOT NULL DEFAULT '' CHECK (length(vat_number) <= 40),
  contact_id uuid REFERENCES contact(id) ON DELETE SET NULL,
  organization_id uuid REFERENCES contact(id) ON DELETE SET NULL,
  verified_at timestamptz,
  blocked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE UNIQUE INDEX shop_customer_email_uq ON shop_customer (lower(email));

-- Einmal-Links per E-Mail (Bestätigung der Registrierung, Anmeldung): nur SHA-256 gespeichert, 30 Minuten gültig
CREATE TABLE shop_token (
  hash bytea PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES shop_customer(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify','login')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX shop_token_customer_idx ON shop_token (customer_id);

-- Sitzungen der Shop-Kunden (Cookie nur für shop.<Domain>): nur SHA-256 gespeichert
CREATE TABLE shop_session (
  hash bytea PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES shop_customer(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shop_session_customer_idx ON shop_session (customer_id);

-- Bestellungen: je Bestellung genau eine Rechnung; Anfrageschlüssel verhindert doppelte Bestellungen
CREATE TABLE shop_order (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES shop_customer(id) ON DELETE RESTRICT,
  receipt_id uuid NOT NULL REFERENCES receipt(id) ON DELETE RESTRICT,
  request_id text NOT NULL CHECK (request_id ~ '^[A-Za-z0-9-]{8,80}$'),
  payment text NOT NULL CHECK (payment IN ('invoice','payrexx')),
  payrexx_gateway_id bigint,
  payrexx_link text CHECK (payrexx_link IS NULL OR length(payrexx_link) <= 500),
  payrexx_status text,
  send_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, request_id)
);
CREATE INDEX shop_order_receipt_idx ON shop_order (receipt_id);
