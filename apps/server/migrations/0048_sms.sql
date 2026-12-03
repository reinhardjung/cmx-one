-- 8.5 SMS wie Altversion (SMSly): Einstellungen der Installation (API-Schlüssel mit dem Instanzschlüssel verschlüsselt)
-- und Postausgang mit Versandkennung gegen doppelten Versand. Kein automatischer Neuversand.
CREATE TABLE sms_settings (
  id         int PRIMARY KEY CHECK (id = 1),
  sender     text NOT NULL DEFAULT '' CHECK (length(sender) <= 11),
  api_key    bytea,
  version    int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id)
);
INSERT INTO sms_settings (id) VALUES (1);

CREATE TABLE sms_message (
  id              uuid PRIMARY KEY,
  idempotency_key text NOT NULL,
  user_id         uuid REFERENCES app_user(id),
  contact_id      uuid REFERENCES contact(id) ON DELETE SET NULL,
  purpose         text NOT NULL CHECK (purpose IN ('manual','alarm','test')),
  recipient       text NOT NULL CHECK (recipient ~ '^\+[1-9][0-9]{6,14}$'),
  message         text NOT NULL CHECK (length(message) BETWEEN 1 AND 1530),
  payload_hash    bytea NOT NULL,
  state           text NOT NULL CHECK (state IN ('sending','accepted','failed','unknown')),
  provider_id     text,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idempotency_key)
);
CREATE INDEX sms_message_created_idx ON sms_message (created_at DESC);
CREATE INDEX sms_message_user_idx ON sms_message (user_id, created_at DESC);

-- Tätigkeit „SMS“ beim Kontakt
ALTER TABLE activity DROP CONSTRAINT activity_source_check;
ALTER TABLE activity ADD CONSTRAINT activity_source_check CHECK (source IN ('manual','videoconference','sms'));
