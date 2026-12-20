-- WordPress-Vorlage (20.12.2026, Reiny): eine Vorlage mit Plugins (wordpress.org) und Grundeinstellungen als JSON
ALTER TABLE system_setting DROP CONSTRAINT system_setting_key_check;
ALTER TABLE system_setting ADD CONSTRAINT system_setting_key_check CHECK (key IN ('date_format','default_currency','storage_quota_bytes','receipt_exempt_note','receipt_terms','default_currency_articles','default_currency_receipts','weather','maps','receipt_payrexx_instance','receipt_payrexx_terminal_id','rustdesk_api_server','wp_template'));
