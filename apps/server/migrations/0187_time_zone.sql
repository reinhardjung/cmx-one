-- Zeitzone der Installation (29.12.2026, Reiny, Regel 173): gewählt beim Einrichten (CMX_TZ), nach einem Wechsel des Landes hier gespeichert
ALTER TABLE system_setting DROP CONSTRAINT system_setting_key_check;
ALTER TABLE system_setting ADD CONSTRAINT system_setting_key_check CHECK (key IN ('date_format','default_currency','storage_quota_bytes','receipt_exempt_note','receipt_terms','default_currency_articles','default_currency_receipts','weather','maps','receipt_payrexx_instance','receipt_payrexx_terminal_id','rustdesk_api_server','wp_template','time_zone'));
