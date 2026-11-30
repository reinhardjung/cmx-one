-- Altversion: Rückbuchung einer ursprünglichen Zahlung (Belastung, die eine frühere Gutschrift rückgängig macht)
ALTER TABLE payment_transaction ADD COLUMN reversal_of_id uuid REFERENCES payment_transaction(id);
ALTER TABLE payment_transaction ADD CONSTRAINT payment_transaction_reversal_self CHECK (reversal_of_id IS NULL OR reversal_of_id <> id);
