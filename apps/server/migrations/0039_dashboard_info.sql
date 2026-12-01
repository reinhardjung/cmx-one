-- 8.3 Dashboard wie CMX One: Wetter (Ort durch die Administration), persönliches Postfach für „Neue E-Mails“.

ALTER TABLE system_setting DROP CONSTRAINT system_setting_key_check;
ALTER TABLE system_setting ADD CONSTRAINT system_setting_key_check CHECK (key IN ('date_format','default_currency','storage_quota_bytes','receipt_exempt_note','receipt_terms','default_currency_articles','default_currency_receipts','weather'));

-- Persönliches Postfach (nur lesend): IMAP-Zugang je Benutzer, Passwort mit dem Benutzerschlüssel verschlüsselt
CREATE TABLE user_mailbox (
  user_id     uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  version     int NOT NULL DEFAULT 1,
  imap_host   text NOT NULL DEFAULT '' CHECK (length(imap_host) <= 253),
  imap_port   int NOT NULL DEFAULT 993 CHECK (imap_port BETWEEN 1 AND 65535),
  imap_tls    text NOT NULL DEFAULT 'imaps' CHECK (imap_tls IN ('imaps', 'starttls')),
  username    text NOT NULL DEFAULT '' CHECK (length(username) <= 255),
  password    bytea,
  folder      text NOT NULL DEFAULT 'INBOX' CHECK (length(btrim(folder)) BETWEEN 1 AND 200),
  webmail_url text NOT NULL DEFAULT '' CHECK (webmail_url = '' OR (webmail_url ~* '^https://' AND length(webmail_url) <= 500)),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
