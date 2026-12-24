-- MailScan, der Spamfilter (24.12.2026, Reiny, Regel 125): Sperrliste für Absender und Prüfung neuer Mails durch die lokale KI.
-- Ohne Zeile in spam_settings ist die KI-Prüfung aus.
CREATE TABLE spam_settings (
  id             smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  mode           text NOT NULL DEFAULT 'off' CHECK (mode IN ('off','observe','move')),
  -- zuletzt an Stalwart übergebene Sperrliste (Prüfsumme) und letzter Fehler dabei
  server_hash    text NOT NULL DEFAULT '',
  server_error   text NOT NULL DEFAULT '',
  -- System-Ticket, wenn ein Kundenpostfach länger nicht erreichbar ist
  ticket_failure boolean NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Geprüfte Postfächer: das eigene Postfach eines CMX-Benutzers (user_id, Zugang steht in user_mailbox) oder ein
-- Kundenpostfach mit eigenem Zugang. Dazu der Lesestand.
CREATE TABLE spam_mailbox (
  id           uuid PRIMARY KEY,
  user_id      uuid UNIQUE REFERENCES app_user(id) ON DELETE CASCADE,
  contact_id   uuid REFERENCES contact(id) ON DELETE SET NULL,
  imap_host    text NOT NULL DEFAULT '',
  imap_port    int NOT NULL DEFAULT 993 CHECK (imap_port BETWEEN 1 AND 65535),
  imap_tls     text NOT NULL DEFAULT 'imaps' CHECK (imap_tls IN ('imaps','starttls')),
  username     text NOT NULL DEFAULT '',
  folder       text NOT NULL DEFAULT 'INBOX',
  -- verschlüsselt mit dem gemeinsamen Schlüssel der Installation, wird nie zurückgegeben
  password     bytea,
  active       boolean NOT NULL DEFAULT true,
  version      int NOT NULL DEFAULT 1,
  -- Lesestand; account = Server, Benutzer und Ordner (geändert oder leer → neuer Anfang)
  account      text NOT NULL DEFAULT '',
  uid_validity bigint NOT NULL DEFAULT 0,
  last_uid     bigint NOT NULL DEFAULT 0,
  -- erfolglose KI-Versuche für die nächste Nachricht
  attempts     int NOT NULL DEFAULT 0,
  error        text NOT NULL DEFAULT '',
  -- seit wann das Postfach nicht erreichbar ist und ob dazu ein Ticket gemeldet wurde
  failed_since timestamptz,
  failure_reported boolean NOT NULL DEFAULT false,
  checked_at   timestamptz,
  next_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id IS NOT NULL OR (imap_host <> '' AND username <> '' AND password IS NOT NULL))
);
CREATE UNIQUE INDEX spam_mailbox_account_idx ON spam_mailbox (lower(imap_host), lower(username), folder) WHERE user_id IS NULL;

-- block = gesperrt für alle (Administration), allow = „Kein Spam“ für ein Postfach
CREATE TABLE spam_sender (
  id         uuid PRIMARY KEY,
  list       text NOT NULL CHECK (list IN ('block','allow')),
  mailbox_id uuid REFERENCES spam_mailbox(id) ON DELETE CASCADE,
  -- Adresse (a@b.ch) oder Domain (b.ch, gilt samt Unterdomains)
  value      text NOT NULL CHECK (length(value) BETWEEN 3 AND 320 AND value = lower(value)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((list = 'block') = (mailbox_id IS NULL))
);
CREATE UNIQUE INDEX spam_sender_block_idx ON spam_sender (value) WHERE list = 'block';
CREATE UNIQUE INDEX spam_sender_allow_idx ON spam_sender (mailbox_id, value) WHERE list = 'allow';

-- Ergebnis je geprüfter Mail (40 Tage, damit der Kundenbericht den ganzen Monat zählt). Betreff und Absender nur bei erkannten; nie der Inhalt.
CREATE TABLE spam_check (
  id           uuid PRIMARY KEY,
  mailbox_id   uuid NOT NULL REFERENCES spam_mailbox(id) ON DELETE CASCADE,
  message_key  text NOT NULL,
  message_id   text NOT NULL DEFAULT '',
  verdict      text NOT NULL CHECK (verdict IN ('ok','spam','phishing','blocked')),
  -- none = nur erkannt, moved = im Spam-Ordner, restored = „Kein Spam“
  action       text NOT NULL DEFAULT 'none' CHECK (action IN ('none','moved','restored')),
  from_address text NOT NULL DEFAULT '',
  from_name    text NOT NULL DEFAULT '',
  subject      text NOT NULL DEFAULT '',
  reason       text NOT NULL DEFAULT '',
  model        text NOT NULL DEFAULT '',
  elapsed_ms   int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mailbox_id, message_key)
);
CREATE INDEX spam_check_mailbox_idx ON spam_check (mailbox_id, created_at DESC);

-- Abschnitt „MailScan“ im Kundenbericht
ALTER TABLE contact_report_setting ADD COLUMN mailscan boolean NOT NULL DEFAULT true;
