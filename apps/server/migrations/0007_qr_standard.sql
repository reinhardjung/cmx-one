-- G03: Zahlungs-QR-Standard je Beleg (auto = Vorschlag) und SEPA-Fähigkeit je Bankverbindung
ALTER TABLE receipt ADD COLUMN qr_standard text NOT NULL DEFAULT 'auto' CHECK (qr_standard IN ('auto', 'swiss', 'epc', 'none'));
ALTER TABLE bank_account ADD COLUMN sepa_enabled boolean NOT NULL DEFAULT true;
-- BIC: für EPC-QR mit IBAN ausserhalb des EWR (z. B. CH) Pflicht
ALTER TABLE bank_account ADD COLUMN bic text NOT NULL DEFAULT '';
