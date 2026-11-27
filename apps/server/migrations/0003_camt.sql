-- =====================================================================================
-- 0003_camt – CAMT.053/.054-Import mit automatischer Zuordnung (Entscheidung O7, 27.11.2026)
-- =====================================================================================
ALTER TABLE payment_transaction ADD COLUMN external_ref text NOT NULL DEFAULT '';
-- Duplikaterkennung: gleiche Bankreferenz je Konto nur einmal
CREATE UNIQUE INDEX payment_transaction_external_ref_uq
  ON payment_transaction (coalesce(bank_account_id, '00000000-0000-0000-0000-000000000000'::uuid), external_ref)
  WHERE external_ref <> '';
CREATE INDEX payment_transaction_import_idx ON payment_transaction (camt_import_id);

ALTER TABLE camt_import
  ADD COLUMN matched_count   int NOT NULL DEFAULT 0 CHECK (matched_count >= 0),
  ADD COLUMN duplicate_count int NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0);
