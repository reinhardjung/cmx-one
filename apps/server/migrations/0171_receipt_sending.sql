-- Belege mit einem Klick verschicken (28.12.2026, Reiny, Regel 151)

-- Art „Rechnung“ für E-Mail-Adressen und Telefonnummern: Empfänger der Belege bzw. Angaben im eigenen Briefkopf
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
VALUES (gen_random_uuid(), 'contact.channelPurpose', 'Rechnung', 'rechnung', 3)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

-- E-Mail-Vorlage je Belegtyp; ohne Zeile gilt der Standard (contracts/receipt-mail.ts)
CREATE TABLE receipt_mail_template (
  receipt_type text PRIMARY KEY CHECK (receipt_type IN ('quote','order_confirmation','delivery_note','invoice','credit_note','receipt')),
  subject      text NOT NULL CHECK (length(subject) <= 500),
  body         text NOT NULL CHECK (length(body) <= 20000)
);
-- HTML-Signatur unter jeder Beleg-Mail (bereinigt); leer = aus dem Kontakt „Unsere Firma“
CREATE TABLE receipt_mail_settings (
  id        int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  signature text NOT NULL DEFAULT '' CHECK (length(signature) <= 100000)
);
INSERT INTO receipt_mail_settings (id) VALUES (1);

-- Dauerhafte, nicht erratbare Adresse je Rechnung: /beleg/<token>
CREATE TABLE receipt_link (
  receipt_id uuid PRIMARY KEY REFERENCES receipt(id) ON DELETE CASCADE,
  token      uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Aufrufe durch Kunden: nur Datum und Uhrzeit, bewusst ohne IP-Adresse und Browser
CREATE TABLE receipt_view (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES receipt(id) ON DELETE CASCADE,
  viewed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX receipt_view_receipt_idx ON receipt_view (receipt_id, viewed_at DESC);

-- Payrexx: Look-&-Feel-Profil der Zahlungsseite, leer = Standard von Payrexx
ALTER TABLE shop_settings ADD COLUMN payrexx_look text NOT NULL DEFAULT '' CHECK (payrexx_look ~ '^[A-Za-z0-9_-]{0,64}$');
