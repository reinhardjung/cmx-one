-- Bankbuchungen im Budget (22.12.2026, Reiny, Regel 115). Eigene Tabellen statt Spalten an der Zahlung: Wer nur Zahlungen
-- sehen darf, erfährt über die Schnittstelle nichts vom Budget.
ALTER TABLE payment_transaction ADD COLUMN counterparty_iban text NOT NULL DEFAULT '';
ALTER TABLE budget_item ADD COLUMN bank_vat_percent numeric(5,2) CHECK (bank_vat_percent BETWEEN 0 AND 100);

CREATE TABLE budget_booking (
  transaction_id uuid PRIMARY KEY REFERENCES payment_transaction(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('assigned','transfer','dismissed')),
  origin text NOT NULL CHECK (origin IN ('manual','auto')),
  source_transaction_id uuid REFERENCES payment_transaction(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id)
);
CREATE TABLE budget_booking_share (
  transaction_id uuid NOT NULL REFERENCES budget_booking(transaction_id) ON DELETE CASCADE,
  budget_item_id uuid NOT NULL REFERENCES budget_item(id) ON DELETE CASCADE,
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),
  position int NOT NULL DEFAULT 0,
  PRIMARY KEY (transaction_id, budget_item_id)
);
CREATE INDEX budget_booking_share_item_idx ON budget_booking_share (budget_item_id);
