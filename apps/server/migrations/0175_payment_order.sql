-- Zahlungsdateien pain.001 für Lieferantenrechnungen (Reiny 28.12.2026, Regel 155): Inhalt und Angaben je Zahlung bleiben
-- eingefroren. Eine Datei ist nur ein Auftrag; bezahlt wird ein Beleg erst über die Bankdatei (CAMT) oder von Hand.
CREATE TABLE payment_order (
  id              uuid PRIMARY KEY,
  message_id      text NOT NULL UNIQUE,          -- MsgId der Datei; die Bank erkennt daran doppelt eingereichte Dateien
  file_name       text NOT NULL,
  bank_account_id uuid NOT NULL REFERENCES bank_account(id),
  execution_date  date NOT NULL,
  xml             text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES app_user(id)
);
CREATE INDEX payment_order_created_idx ON payment_order (created_at DESC);

CREATE TABLE payment_order_item (
  id           uuid PRIMARY KEY,
  order_id     uuid NOT NULL REFERENCES payment_order(id) ON DELETE CASCADE,
  position     integer NOT NULL,
  receipt_id   uuid NOT NULL REFERENCES receipt(id),
  amount       numeric(14,2) NOT NULL CHECK (amount > 0),
  currency     char(3) NOT NULL,
  name         text NOT NULL,
  street       text NOT NULL DEFAULT '',
  house_number text NOT NULL DEFAULT '',
  postal_code  text NOT NULL DEFAULT '',
  town         text NOT NULL,
  country      char(2) NOT NULL,
  iban         text NOT NULL,
  reference    text NOT NULL DEFAULT '',
  message      text NOT NULL DEFAULT '',
  released_at  timestamptz,                      -- nicht ausgeführt, die Rechnung ist wieder frei
  released_by  uuid REFERENCES app_user(id)
);
-- Schutz vor doppelter Zahlung: ein Beleg steht höchstens in einer gültigen Zahlungsdatei
CREATE UNIQUE INDEX payment_order_item_once ON payment_order_item (receipt_id) WHERE released_at IS NULL;
CREATE INDEX payment_order_item_order_idx ON payment_order_item (order_id);
