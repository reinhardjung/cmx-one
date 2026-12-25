-- Belegeingang (Reiny 25.12.2026, Regel 133): PDF-Belege aus ausgewählten Postfächern als Entwurf im Einkauf anlegen,
-- Ablage der Belege in Dateien → Business nach Jahr, Kunden/Lieferanten und Belegtyp.
CREATE TABLE receipt_inbox (
  id                  uuid PRIMARY KEY,
  version             integer NOT NULL DEFAULT 1,
  label               text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 255),
  enabled             boolean NOT NULL DEFAULT true,
  imap_host           text NOT NULL,
  imap_port           integer NOT NULL CHECK (imap_port BETWEEN 1 AND 65535),
  imap_tls            text NOT NULL CHECK (imap_tls IN ('imaps','starttls')),
  imap_folder         text NOT NULL DEFAULT 'INBOX',
  username            text NOT NULL,
  password            bytea,                       -- verschlüsselt (Instanzschlüssel, an die Zeile gebunden)
  responsible_user_id uuid REFERENCES app_user(id) ON DELETE SET NULL,
  -- Abrufstand: nur Mails nach dem Einschalten; das Postfach wird nur gelesen (EXAMINE)
  uid_validity        bigint,
  last_uid            bigint NOT NULL DEFAULT 0,
  -- Versuche für die nächste Mail; danach wird sie übersprungen und gemeldet
  attempts            integer NOT NULL DEFAULT 0,
  poll_lease_until    timestamptz,
  last_poll_at        timestamptz,
  last_error          text NOT NULL DEFAULT '',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX receipt_inbox_account_idx ON receipt_inbox (lower(imap_host), lower(username), imap_folder);

-- Jedes gelesene PDF; mit receipt_id zugleich Herkunft und Zahlungsangaben des Belegs
CREATE TABLE receipt_intake (
  id              uuid PRIMARY KEY,
  inbox_id        uuid REFERENCES receipt_inbox(id) ON DELETE SET NULL,
  message_id      text NOT NULL DEFAULT '',
  received_at     timestamptz NOT NULL DEFAULT now(),
  sender          text NOT NULL DEFAULT '',
  subject         text NOT NULL DEFAULT '',
  file_name       text NOT NULL DEFAULT '',
  sha256          bytea NOT NULL,
  -- draft = Entwurf angelegt, attachment = Beilage zu einem Entwurf, review = nur in «Noch zu prüfen», duplicate = schon vorhanden
  result          text NOT NULL CHECK (result IN ('draft','attachment','review','duplicate')),
  receipt_id      uuid REFERENCES receipt(id) ON DELETE SET NULL,
  file_id         uuid REFERENCES file(id) ON DELETE SET NULL,
  supplier        text NOT NULL DEFAULT '',
  external_number text NOT NULL DEFAULT '',
  iban            text NOT NULL DEFAULT '',
  reference       text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX receipt_intake_sha_idx ON receipt_intake (sha256);
CREATE UNIQUE INDEX receipt_intake_receipt_idx ON receipt_intake (receipt_id) WHERE receipt_id IS NOT NULL AND result = 'draft';
CREATE INDEX receipt_intake_file_idx ON receipt_intake (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX receipt_intake_iban_idx ON receipt_intake (iban) WHERE iban <> '';
CREATE TABLE receipt_intake_hint (
  intake_id uuid NOT NULL REFERENCES receipt_intake(id) ON DELETE CASCADE,
  position  integer NOT NULL,
  tone      text NOT NULL CHECK (tone IN ('info','warn')),
  text      text NOT NULL,
  PRIMARY KEY (intake_id, position)
);

-- Von CMX angelegte Ordner: am Schlüssel wiedererkannt, auch wenn sie umbenannt oder verschoben wurden
ALTER TABLE folder ADD COLUMN auto_key text;
CREATE UNIQUE INDEX folder_auto_key_idx ON folder (auto_key) WHERE auto_key IS NOT NULL;

-- Jahr der Ablage von Hand; leer = aus Leistungszeitraum und Belegdatum
ALTER TABLE receipt ADD COLUMN filing_year integer CHECK (filing_year BETWEEN 1990 AND 2100);

-- Eigene Belege: das versendete PDF liegt auch in den Dateien. Frühere Sendungen gelten als erledigt.
ALTER TABLE receipt_delivery ADD COLUMN file_id uuid REFERENCES file(id) ON DELETE SET NULL;
ALTER TABLE receipt_delivery ADD COLUMN filed_at timestamptz;
UPDATE receipt_delivery SET filed_at = now() WHERE state = 'accepted';
CREATE INDEX receipt_delivery_unfiled_idx ON receipt_delivery (accepted_at) WHERE state = 'accepted' AND filed_at IS NULL;
CREATE INDEX receipt_delivery_file_idx ON receipt_delivery (file_id) WHERE file_id IS NOT NULL;
