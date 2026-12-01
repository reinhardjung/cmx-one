-- Altversion „E-Mail-Eingänge“ (5.7): Support-Postfächer per IMAP, Zuordnung über Message-ID/References,
-- Quarantäne, öffentliche Antworten per SMTP. Ticketnummer T-000001 wie Altversion.

-- ---------------------------------------------------------------- Ticketnummer
CREATE SEQUENCE ticket_number_seq;
ALTER TABLE ticket ADD COLUMN number text;
UPDATE ticket t SET number = 'T-' || lpad(x.n::text, 6, '0')
  FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS n FROM ticket) x WHERE x.id = t.id;
SELECT setval('ticket_number_seq', (SELECT count(*) FROM ticket) + 1, false);
ALTER TABLE ticket ALTER COLUMN number SET DEFAULT 'T-' || lpad(nextval('ticket_number_seq')::text, 6, '0');
ALTER TABLE ticket ALTER COLUMN number SET NOT NULL;
CREATE UNIQUE INDEX ticket_number_key ON ticket (number);

-- ---------------------------------------------------------------- Eingänge
CREATE TABLE ticket_inbox (
  id                  uuid PRIMARY KEY,
  version             int NOT NULL DEFAULT 1,
  label               text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 255),
  address             citext NOT NULL UNIQUE,
  enabled             boolean NOT NULL DEFAULT false,
  imap_host           text NOT NULL,
  imap_port           int NOT NULL CHECK (imap_port BETWEEN 1 AND 65535),
  imap_tls            text NOT NULL CHECK (imap_tls IN ('imaps', 'starttls')),
  imap_folder         text NOT NULL DEFAULT 'INBOX',
  smtp_host           text NOT NULL,
  smtp_port           int NOT NULL CHECK (smtp_port BETWEEN 1 AND 65535),
  smtp_tls            text NOT NULL CHECK (smtp_tls IN ('starttls', 'smtps')),
  username            text NOT NULL,
  password            bytea,                                  -- verschlüsselt (Instanzschlüssel, an Zeile gebunden)
  from_name           text NOT NULL DEFAULT '',
  sender_policy       text NOT NULL DEFAULT 'any' CHECK (sender_policy IN ('any', 'allowlist')),
  responsible_user_id uuid REFERENCES app_user(id) ON DELETE SET NULL,
  auto_ack            boolean NOT NULL DEFAULT false,
  -- Abrufstand: nur Nachrichten nach der ersten Aktivierung (UIDVALIDITY/UID), Postfach wird nur gelesen (EXAMINE)
  uid_validity        bigint,
  last_uid            bigint NOT NULL DEFAULT 0,
  poll_lease_until    timestamptz,
  last_poll_at        timestamptz,
  last_error          text NOT NULL DEFAULT '',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ticket_inbox_sender (
  inbox_id uuid NOT NULL REFERENCES ticket_inbox(id) ON DELETE CASCADE,
  pattern  citext NOT NULL,
  PRIMARY KEY (inbox_id, pattern)
);
CREATE TABLE ticket_inbox_group (
  inbox_id uuid NOT NULL REFERENCES ticket_inbox(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES lookup_value(id) ON DELETE CASCADE,
  PRIMARY KEY (inbox_id, group_id)
);

-- ---------------------------------------------------------------- Eingangsprotokoll
CREATE TABLE inbound_mail (
  id           uuid PRIMARY KEY,
  inbox_id     uuid NOT NULL REFERENCES ticket_inbox(id) ON DELETE CASCADE,
  uid_validity bigint NOT NULL,
  uid          bigint NOT NULL,
  message_key  text NOT NULL,                                 -- sha256 der Message-ID (bzw. Postfachposition)
  message_id   text,
  sender       citext NOT NULL DEFAULT '',
  subject      text NOT NULL DEFAULT '',
  size_bytes   int NOT NULL DEFAULT 0,
  state        text NOT NULL CHECK (state IN ('processed', 'quarantined', 'discarded')),
  reason       text NOT NULL DEFAULT '',
  ticket_id    uuid REFERENCES ticket(id) ON DELETE SET NULL,
  raw          bytea,                                         -- nur solange zurückgestellt
  received_at  timestamptz NOT NULL DEFAULT now(),
  resolved_by  uuid REFERENCES app_user(id) ON DELETE SET NULL,
  UNIQUE (inbox_id, uid_validity, uid)
);
CREATE INDEX inbound_mail_key_idx ON inbound_mail (inbox_id, message_key);
CREATE INDEX inbound_mail_state_idx ON inbound_mail (state, received_at DESC);

-- Zuordnung Message-ID → Ticket (eingehend und ausgehend)
CREATE TABLE ticket_mail_thread (
  inbox_id    uuid NOT NULL REFERENCES ticket_inbox(id) ON DELETE CASCADE,
  message_key text NOT NULL,
  ticket_id   uuid NOT NULL REFERENCES ticket(id) ON DELETE CASCADE,
  message_id  text NOT NULL,
  inbound     boolean NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (inbox_id, message_key)
);
CREATE INDEX ticket_mail_thread_ticket_idx ON ticket_mail_thread (ticket_id, created_at);

-- Freigegebene Gesprächspartner je Ticket und Eingang
CREATE TABLE ticket_mail_contact (
  inbox_id  uuid NOT NULL REFERENCES ticket_inbox(id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL REFERENCES ticket(id) ON DELETE CASCADE,
  address   citext NOT NULL,
  PRIMARY KEY (inbox_id, ticket_id, address)
);

-- ---------------------------------------------------------------- Ausgang (Antworten, Eingangsbestätigungen)
CREATE TABLE ticket_mail_out (
  id           uuid PRIMARY KEY,
  inbox_id     uuid NOT NULL REFERENCES ticket_inbox(id) ON DELETE CASCADE,
  ticket_id    uuid NOT NULL REFERENCES ticket(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('reply', 'ack')),
  comment_id   uuid REFERENCES record_comment(id) ON DELETE SET NULL,
  inbound_id   uuid UNIQUE REFERENCES inbound_mail(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  user_id      uuid REFERENCES app_user(id) ON DELETE SET NULL,
  recipient    citext NOT NULL,
  subject      text NOT NULL,
  body         text NOT NULL,
  message_id   text NOT NULL,
  in_reply_to  text,
  refs         text NOT NULL DEFAULT '',
  state        text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'leased', 'sending', 'accepted', 'failed', 'unknown')),
  attempts     int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token  uuid,
  lease_until  timestamptz,
  last_error   text NOT NULL DEFAULT '',
  accepted_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ticket_mail_out_reply_key ON ticket_mail_out (comment_id, inbox_id, recipient) WHERE kind = 'reply';
CREATE INDEX ticket_mail_out_queue_idx ON ticket_mail_out (state, available_at);
CREATE INDEX ticket_mail_out_ticket_idx ON ticket_mail_out (ticket_id, created_at);

-- ---------------------------------------------------------------- Kundenantworten als öffentliche Kommentare
ALTER TABLE record_comment ADD COLUMN external_email citext;
ALTER TABLE record_comment ADD COLUMN inbound_id uuid REFERENCES inbound_mail(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
