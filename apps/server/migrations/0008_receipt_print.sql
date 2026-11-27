-- G40: Druckvorlage der Belege (Briefprofil und Fusstext je Belegart, MWST-befreit-Hinweis, AGB)
ALTER TABLE system_setting DROP CONSTRAINT system_setting_key_check;
ALTER TABLE system_setting ADD CONSTRAINT system_setting_key_check CHECK (key IN ('date_format','default_currency','storage_quota_bytes','receipt_exempt_note','receipt_terms'));
ALTER TABLE system_setting ADD CONSTRAINT system_setting_text_length CHECK (length(value) <= 20000);
INSERT INTO system_setting (key, value) VALUES ('receipt_exempt_note', ''), ('receipt_terms', '');

CREATE TABLE receipt_print_type (
  receipt_type text PRIMARY KEY CHECK (receipt_type IN ('quote','order_confirmation','delivery_note','invoice','credit_note','receipt')),
  profile      text NOT NULL DEFAULT 'dl_left' CHECK (profile IN ('dl_left','dl_right','c5_left','c5_right','c4_left','c4_right')),
  footer       text NOT NULL DEFAULT '' CHECK (length(footer) <= 4000)
);
-- Standardtexte der Originalvorlage; leer = Fusstext der Rechnung
INSERT INTO receipt_print_type (receipt_type, profile, footer) VALUES
  ('quote', 'dl_left', '**Vielen Dank für die Anfrage und das Vertrauen in meine Dienstleistungen**'),
  ('order_confirmation', 'dl_left', ''),
  ('delivery_note', 'dl_left', '**Vielen Dank für das Vertrauen in meine Dienstleistungen**'),
  ('invoice', 'dl_left', '**Vielen Dank für den Auftrag und das Vertrauen in meine Dienstleistungen**'),
  ('credit_note', 'dl_left', '**Vielen Dank für das Vertrauen in meine Dienstleistungen**'),
  ('receipt', 'dl_left', '**Vielen Dank für das Vertrauen in meine Dienstleistungen**');
