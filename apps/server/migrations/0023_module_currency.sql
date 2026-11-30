-- Altversion „Einstellungen · Artikel/Belege“: eigene Standardwährung je Fachbereich (aus dessen Länderauswahl)
ALTER TABLE system_setting DROP CONSTRAINT system_setting_key_check;
ALTER TABLE system_setting ADD CONSTRAINT system_setting_key_check CHECK (key IN ('date_format','default_currency','storage_quota_bytes','receipt_exempt_note','receipt_terms','default_currency_articles','default_currency_receipts'));
ALTER TABLE system_setting ADD CONSTRAINT system_setting_module_currency CHECK (key NOT IN ('default_currency_articles','default_currency_receipts') OR value ~ '^[A-Z]{3}$');
