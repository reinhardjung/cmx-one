-- Welle 4 (G25, G26): Termine im Kalender und Zeiterfassung je Aufgabe, Ticket oder Projekt.

-- ------------------------------------------------------------------ G25 Termine
-- Lokale Zeit (Europe/Zurich) mit getrenntem Datum und Uhrzeit; ganztägig ohne Uhrzeit.
CREATE TABLE appointment (
  id               uuid PRIMARY KEY,
  title            text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  description      text NOT NULL DEFAULT '',
  location         text NOT NULL DEFAULT '',
  all_day          boolean NOT NULL DEFAULT false,
  start_date       date NOT NULL,
  start_time       time,
  end_date         date NOT NULL,
  end_time         time,
  contact_id       uuid REFERENCES contact(id),
  project_id       uuid REFERENCES project(id),
  meeting_id       uuid REFERENCES video_meeting(id) ON DELETE SET NULL,
  reminder_minutes int CHECK (reminder_minutes IS NULL OR reminder_minutes BETWEEN 0 AND 10080),
  -- Erinnerung verschickt für diesen Beginn/Vorlauf (Änderung von Beginn oder Vorlauf → erneut)
  reminder_sent_key text,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false,
  CHECK (end_date >= start_date),
  CHECK (all_day OR (start_time IS NOT NULL AND end_time IS NOT NULL))
);
CREATE INDEX appointment_range_idx ON appointment (start_date, end_date) WHERE deleted_at IS NULL;
CREATE INDEX appointment_project_idx ON appointment (project_id) WHERE project_id IS NOT NULL;

CREATE TABLE appointment_user (
  appointment_id uuid NOT NULL REFERENCES appointment(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  position       int NOT NULL DEFAULT 0,
  PRIMARY KEY (appointment_id, user_id)
);
CREATE INDEX appointment_user_idx ON appointment_user (user_id);

-- ohne Kaskade: beim Zusammenführen von Kontakten werden Teilnehmende umgehängt
CREATE TABLE appointment_contact (
  appointment_id uuid NOT NULL REFERENCES appointment(id) ON DELETE CASCADE,
  contact_id     uuid NOT NULL REFERENCES contact(id),
  position       int NOT NULL DEFAULT 0,
  PRIMARY KEY (appointment_id, contact_id)
);
CREATE INDEX appointment_contact_idx ON appointment_contact (contact_id);

-- ------------------------------------------------------------------ G26 Zeiterfassung
CREATE TABLE time_entry (
  id            uuid PRIMARY KEY,
  user_id       uuid REFERENCES app_user(id),
  entry_date    date NOT NULL,
  minutes       int NOT NULL DEFAULT 0 CHECK (minutes BETWEEN 0 AND 1440),
  description   text NOT NULL DEFAULT '',
  billable      boolean NOT NULL DEFAULT false,
  rate          numeric(12,2) CHECK (rate IS NULL OR rate >= 0),
  task_id       uuid REFERENCES task(id),
  ticket_id     uuid REFERENCES ticket(id),
  project_id    uuid REFERENCES project(id),
  running_since timestamptz,
  receipt_id    uuid REFERENCES receipt(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false,
  CHECK (num_nonnulls(task_id, ticket_id, project_id) = 1),
  CHECK (running_since IS NOT NULL OR minutes > 0),
  CHECK (receipt_id IS NULL OR (billable AND running_since IS NULL))
);
CREATE INDEX time_entry_task_idx ON time_entry (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX time_entry_ticket_idx ON time_entry (ticket_id) WHERE ticket_id IS NOT NULL;
CREATE INDEX time_entry_project_idx ON time_entry (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX time_entry_user_date_idx ON time_entry (user_id, entry_date);
CREATE INDEX time_entry_receipt_idx ON time_entry (receipt_id) WHERE receipt_id IS NOT NULL;
-- höchstens ein laufender Timer je Benutzer
CREATE UNIQUE INDEX time_entry_one_running ON time_entry (user_id) WHERE running_since IS NOT NULL AND deleted_at IS NULL;

-- Übernahme: bisherige Zeitbuchungen der Aufgaben (nicht verrechenbar, da nie als solche erfasst)
INSERT INTO time_entry (id, user_id, entry_date, minutes, description, billable, task_id, created_by, updated_by)
SELECT id, user_id, entry_date, minutes, note, false, task_id, created_by, created_by FROM task_time_entry;

-- Übernahme: manuell erfasste Minuten ohne Buchungen (je höchstens 1440 Minuten pro Eintrag)
INSERT INTO time_entry (id, user_id, entry_date, minutes, description, billable, task_id)
SELECT gen_random_uuid(), t.responsible_user_id, (t.updated_at AT TIME ZONE 'Europe/Zurich')::date, least(1440, t.time_spent_minutes - g * 1440),
       'Übernommen aus „Erfasste Zeit“', false, t.id
  FROM task t, generate_series(0, (t.time_spent_minutes - 1) / 1440) g
 WHERE t.time_spent_minutes > 0 AND NOT EXISTS (SELECT 1 FROM task_time_entry x WHERE x.task_id = t.id);

INSERT INTO time_entry (id, user_id, entry_date, minutes, description, billable, ticket_id)
SELECT gen_random_uuid(), t.responsible_user_id, (t.updated_at AT TIME ZONE 'Europe/Zurich')::date, least(1440, t.time_spent_minutes - g * 1440),
       'Übernommen aus „Erfasste Zeit“', false, t.id
  FROM ticket t, generate_series(0, (t.time_spent_minutes - 1) / 1440) g
 WHERE t.time_spent_minutes > 0;

DROP TABLE task_time_entry;

-- time_spent_minutes bleibt als vom Server gepflegte Summe der Zeiteinträge (Listen, Kennzahlen)
UPDATE task SET time_spent_minutes = coalesce((SELECT sum(minutes) FROM time_entry e WHERE e.task_id = task.id AND e.deleted_at IS NULL), 0);
UPDATE ticket SET time_spent_minutes = coalesce((SELECT sum(minutes) FROM time_entry e WHERE e.ticket_id = ticket.id AND e.deleted_at IS NULL), 0);
