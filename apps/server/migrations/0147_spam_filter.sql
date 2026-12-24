-- Spamfilter (24.12.2026, Reiny, Regel 124): Sperrliste für Absender und Prüfung neuer Mails durch die lokale KI.
-- Ohne Zeile in spam_settings ist die KI-Prüfung aus.
CREATE TABLE spam_settings (
  id             smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  mode           text NOT NULL DEFAULT 'off' CHECK (mode IN ('off','observe','move')),
  -- zuletzt an Stalwart übergebene Sperrliste (Prüfsumme) und letzter Fehler dabei
  server_hash    text NOT NULL DEFAULT '',
  server_error   text NOT NULL DEFAULT '',
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- block = gesperrt für alle (Administration), allow = „Kein Spam“ einer Person für ihr Postfach
CREATE TABLE spam_sender (
  id         uuid PRIMARY KEY,
  list       text NOT NULL CHECK (list IN ('block','allow')),
  user_id    uuid REFERENCES app_user(id) ON DELETE CASCADE,
  -- Adresse (a@b.ch) oder Domain (b.ch, gilt samt Unterdomains)
  value      text NOT NULL CHECK (length(value) BETWEEN 3 AND 320 AND value = lower(value)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((list = 'block') = (user_id IS NULL))
);
CREATE UNIQUE INDEX spam_sender_block_idx ON spam_sender (value) WHERE list = 'block';
CREATE UNIQUE INDEX spam_sender_allow_idx ON spam_sender (user_id, value) WHERE list = 'allow';

-- Lesestand je Postfach; account = Server, Benutzer und Ordner (geändert → neuer Anfang)
CREATE TABLE spam_mailbox (
  user_id      uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  account      text NOT NULL,
  uid_validity bigint NOT NULL,
  last_uid     bigint NOT NULL,
  -- erfolglose KI-Versuche für die nächste Nachricht
  attempts     int NOT NULL DEFAULT 0,
  error        text NOT NULL DEFAULT '',
  checked_at   timestamptz,
  next_at      timestamptz NOT NULL DEFAULT now()
);

-- Ergebnis je geprüfter Mail (30 Tage). Betreff und Absender nur bei aussortierten; nie der Inhalt.
CREATE TABLE spam_check (
  id           uuid PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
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
  UNIQUE (user_id, message_key)
);
CREATE INDEX spam_check_user_idx ON spam_check (user_id, created_at DESC);
