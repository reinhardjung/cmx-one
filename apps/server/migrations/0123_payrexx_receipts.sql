-- Payrexx für alle Rechnungen (22.12.2026): Zahlungsseiten („Gateways“) je Rechnung, angelegt erst beim Klick auf
-- „Jetzt online bezahlen“ (oder bei einer Shop-Bestellung mit Payrexx). Zahlungen werden nach Nachfrage bei Payrexx
-- verbucht (payment_transaction.external_ref = 'payrexx:<id>').
CREATE TABLE payrexx_gateway (
  id bigint PRIMARY KEY CHECK (id > 0),
  receipt_id uuid NOT NULL REFERENCES receipt(id) ON DELETE CASCADE,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  currency char(3) NOT NULL,
  link text NOT NULL CHECK (link ~ '^https://' AND length(link) <= 500),
  status text NOT NULL DEFAULT '' CHECK (length(status) <= 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz
);
CREATE INDEX payrexx_gateway_receipt_idx ON payrexx_gateway (receipt_id, created_at DESC);
