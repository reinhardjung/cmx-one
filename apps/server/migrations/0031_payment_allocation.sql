-- Altversion „Zahlungszuordnung“: eine Zahlung auf mehrere Belege verteilen, offener Rest bleibt
CREATE TABLE payment_allocation (
  id uuid PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES payment_transaction(id) ON DELETE CASCADE,
  receipt_id uuid NOT NULL REFERENCES receipt(id),
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),
  position int NOT NULL DEFAULT 0
);
CREATE INDEX payment_allocation_receipt_idx ON payment_allocation (receipt_id);
CREATE UNIQUE INDEX payment_allocation_once ON payment_allocation (transaction_id, receipt_id);
-- Bisherige Einzelzuordnung übernehmen (ganzer Zahlungsbetrag)
INSERT INTO payment_allocation (id, transaction_id, receipt_id, amount, position)
SELECT gen_random_uuid(), id, receipt_id, amount, 0 FROM payment_transaction WHERE receipt_id IS NOT NULL AND amount <> 0;
