-- Server: Provider und Betriebssystem als Nachschlagetabellen (Entscheid 15.12.2026). Der Server speichert weiterhin die
-- Bezeichnung (server.provider, server.os). Vorgaben: hosttech; Ubuntu 24.04 LTS und Ubuntu 26.04 LTS.
ALTER TABLE lookup_value DROP CONSTRAINT lookup_type_allowed;
ALTER TABLE lookup_value ADD CONSTRAINT lookup_type_allowed CHECK (type IN (
  'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
  'contact.channelPurpose','contact.messenger','contact.social',
  'article.category','article.type','article.brand','article.unit','article.size','article.color',
  'receipt.vatRate','receipt.paymentTerms','receipt.paymentMethod','receipt.paymentReason',
  'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location','inventory.status','inventory.tag',
  'file.tag','file.documentType','project.group','project.status','project.taskStatus','project.ticketStatus',
  'instance.type','server.provider','server.os','time.hourlyRate'));

INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), d.type, d.label, lower(d.label), d.ord
FROM (VALUES ('server.provider', 'hosttech', 0), ('server.os', 'Ubuntu 24.04 LTS', 0), ('server.os', 'Ubuntu 26.04 LTS', 1)) AS d(type, label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

-- bereits verwendete Werte übernehmen, damit sie wählbar bleiben
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'server.provider', x.v, lower(x.v), 10
FROM (SELECT DISTINCT btrim(provider) AS v FROM server WHERE deleted_at IS NULL AND btrim(coalesce(provider, '')) <> '') x
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), 'server.os', x.v, lower(x.v), 10
FROM (SELECT DISTINCT btrim(os) AS v FROM server WHERE deleted_at IS NULL AND btrim(coalesce(os, '')) <> '') x
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;

-- Fernwartung: API-Server von RustDesk Pro (leer = OSS) für alle beteiligten Geräte (15.12.2026)
ALTER TABLE system_setting DROP CONSTRAINT system_setting_key_check;
ALTER TABLE system_setting ADD CONSTRAINT system_setting_key_check CHECK (key IN ('date_format','default_currency','storage_quota_bytes','receipt_exempt_note','receipt_terms','default_currency_articles','default_currency_receipts','weather','maps','receipt_payrexx_instance','receipt_payrexx_terminal_id','rustdesk_api_server'));
ALTER TABLE system_setting ADD CONSTRAINT system_setting_rustdesk_api CHECK (key <> 'rustdesk_api_server' OR value = '' OR value ~ '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$');
INSERT INTO system_setting (key, value) VALUES ('rustdesk_api_server', '') ON CONFLICT (key) DO NOTHING;
