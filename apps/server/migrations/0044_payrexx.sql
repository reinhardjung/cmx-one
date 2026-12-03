-- 3.6 Payrexx „Jetzt online bezahlen“ (Altversion 046_receipt_pdf_sender_payment): Instanz und Terminal-ID in der Druckvorlage
ALTER TABLE system_setting DROP CONSTRAINT system_setting_key_check;
ALTER TABLE system_setting ADD CONSTRAINT system_setting_key_check CHECK (key IN ('date_format','default_currency','storage_quota_bytes','receipt_exempt_note','receipt_terms','default_currency_articles','default_currency_receipts','weather','maps','receipt_payrexx_instance','receipt_payrexx_terminal_id'));
ALTER TABLE system_setting ADD CONSTRAINT system_setting_payrexx_instance CHECK (key <> 'receipt_payrexx_instance' OR value ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)?$');
ALTER TABLE system_setting ADD CONSTRAINT system_setting_payrexx_terminal CHECK (key <> 'receipt_payrexx_terminal_id' OR (length(value) <= 255 AND value !~ '[[:cntrl:]]'));
INSERT INTO system_setting (key, value) VALUES ('receipt_payrexx_instance', ''), ('receipt_payrexx_terminal_id', '');
