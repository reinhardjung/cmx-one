-- KI-Mitarbeiter „Cemi“ (22.12.2026, Reiny, Regel 117). Ohne Zeile in ai_employee gelten die Vorgaben (eingeschaltet, Cemi,
-- Wolke, 06:00, Tickets der Gruppe Support). Vorschläge gehören immer der zuständigen Person; sie ändern und versenden nichts.
CREATE TABLE ai_employee (
  id           smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled      boolean NOT NULL,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 30),
  avatar       text NOT NULL CHECK (avatar IN ('cloud','person','robot')),
  day_overview boolean NOT NULL,
  ready_at     text NOT NULL CHECK (ready_at ~ '^0[5-8]:[03]0$'),
  tickets      boolean NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
-- Ticketgruppen, deren Tickets vorbereitet werden (gilt nur mit einer Zeile in ai_employee)
CREATE TABLE ai_employee_group (
  group_id uuid PRIMARY KEY REFERENCES lookup_value(id) ON DELETE CASCADE
);

-- Einleitungssatz des Tagesüberblicks; keys = Punkte, die die KI kannte (sind sie erledigt, wird er nicht mehr gezeigt)
CREATE TABLE ai_day_intro (
  user_id    uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  day        date NOT NULL,
  text       text,
  keys       text[] NOT NULL DEFAULT '{}',
  model      text NOT NULL DEFAULT '',
  attempts   int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

CREATE TABLE ai_ticket_prep (
  id               uuid PRIMARY KEY,
  ticket_id        uuid NOT NULL REFERENCES ticket(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  state            text NOT NULL CHECK (state IN ('queued','running','done')),
  -- nächster Schritt der KI: 0 = Zusammenfassung, 1 = Antwortentwurf
  step             int NOT NULL DEFAULT 0 CHECK (step IN (0, 1)),
  attempts         int NOT NULL DEFAULT 0,
  next_at          timestamptz NOT NULL DEFAULT now(),
  -- Stand des Tickets (Betreff, Beschreibung, letzte Nachricht des Kunden), zu dem der Vorschlag gehört
  fingerprint      text NOT NULL,
  model            text NOT NULL DEFAULT '',
  summary          text,
  priority         text CHECK (priority IN ('low','normal','high','urgent')),
  priority_reason  text NOT NULL DEFAULT '',
  contact_id       uuid REFERENCES contact(id) ON DELETE SET NULL,
  contact_reason   text NOT NULL DEFAULT '',
  knowledge_id     uuid REFERENCES knowledge_entry(id) ON DELETE SET NULL,
  reply            text,
  skipped          int NOT NULL DEFAULT 0,
  error            text NOT NULL DEFAULT '',
  elapsed_ms       int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  prepared_at      timestamptz,
  used_contact_at  timestamptz,
  used_priority_at timestamptz,
  used_reply_at    timestamptz,
  -- zuletzt übernommen; bleibt für die Auswertung auch nach einem neuen Vorschlag stehen
  used_at          timestamptz,
  UNIQUE (ticket_id, user_id)
);
CREATE INDEX ai_ticket_prep_user_idx ON ai_ticket_prep (user_id, prepared_at DESC);
CREATE INDEX ai_ticket_prep_queue_idx ON ai_ticket_prep (next_at) WHERE state <> 'done';
CREATE TABLE ai_ticket_prep_fact (
  prep_id     uuid NOT NULL REFERENCES ai_ticket_prep(id) ON DELETE CASCADE,
  ordinal     int NOT NULL,
  ref         text NOT NULL,
  kind        text NOT NULL,
  title       text NOT NULL,
  detail      text NOT NULL,
  occurred_at timestamptz,
  PRIMARY KEY (prep_id, ordinal)
);
