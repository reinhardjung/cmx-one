-- 8.5 Alarmierung wie Altversion (alerts_app.py, Projects MONITORING.md): Alarmempfänger, Alarm-Schlüssel je Quelle
-- (nur Hash), Vorfälle mit genau einem Support-Ticket je aktivem Vorfall, Ereignisbelege gegen Doppelverarbeitung,
-- Versandprotokoll für E-Mail/SMS (je Vorfallzustand höchstens einmal, kein automatischer Neuversand).
CREATE TABLE alarm_settings (
  id             int PRIMARY KEY CHECK (id = 1),
  email          text NOT NULL DEFAULT '' CHECK (length(email) <= 254),
  phone          text NOT NULL DEFAULT '' CHECK (phone = '' OR phone ~ '^\+[1-9][0-9]{6,14}$'),
  sender_user_id uuid REFERENCES app_user(id),
  version        int NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
INSERT INTO alarm_settings (id) VALUES (1);

CREATE TABLE alarm_key (
  id           uuid PRIMARY KEY,
  label        text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  source       text NOT NULL CHECK (source IN ('system','uptime-kuma','beszel','wazuh','crowdsec','kopia','cmx-guard')),
  token_hash   bytea NOT NULL UNIQUE,
  created_by   uuid REFERENCES app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE TABLE alarm_incident (
  id               uuid PRIMARY KEY,
  source           text NOT NULL CHECK (source IN ('system','uptime-kuma','beszel','wazuh','crowdsec','kopia','cmx-guard')),
  incident_key     text NOT NULL CHECK (length(incident_key) BETWEEN 1 AND 200),
  summary          text NOT NULL,
  state            text NOT NULL CHECK (state IN ('firing','resolved')),
  severity         text NOT NULL CHECK (severity IN ('info','warning','critical')),
  ticket_id        uuid REFERENCES ticket(id) ON DELETE SET NULL,
  cycle            int NOT NULL DEFAULT 1,
  last_occurred_at bigint NOT NULL,
  last_sequence    int NOT NULL DEFAULT 0,
  last_event_at    timestamptz NOT NULL DEFAULT now(),
  last_comment_at  timestamptz,
  events           int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, incident_key)
);

CREATE TABLE alarm_event (
  source       text NOT NULL,
  event_id     text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 200),
  payload_hash bytea NOT NULL,
  incident_id  uuid REFERENCES alarm_incident(id) ON DELETE CASCADE,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, event_id)
);

CREATE TABLE alarm_delivery (
  id          uuid PRIMARY KEY,
  incident_id uuid REFERENCES alarm_incident(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('firing','resolved','test')),
  cycle       int NOT NULL DEFAULT 0,
  channel     text NOT NULL CHECK (channel IN ('email','sms')),
  recipient   text NOT NULL,
  state       text NOT NULL CHECK (state IN ('sending','accepted','failed','unknown','not_configured')),
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (incident_id, kind, cycle, channel)
);
CREATE INDEX alarm_delivery_test_idx ON alarm_delivery (created_at DESC) WHERE kind = 'test';
