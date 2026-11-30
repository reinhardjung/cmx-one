-- Aufgaben wie CMX Projects (Altversion): Unteraufgaben, Meilensteine, Abhängigkeiten („Erforderliche Aufgabe“),
-- Zeitbuchungen mit Person, Datum, Dauer und Notiz (Summe = erfasste Zeit)
ALTER TABLE task ADD COLUMN parent_task_id uuid REFERENCES task(id);
ALTER TABLE task ADD COLUMN is_milestone boolean NOT NULL DEFAULT false;
ALTER TABLE task ADD CONSTRAINT task_parent_self CHECK (parent_task_id IS NULL OR parent_task_id <> id);
CREATE INDEX task_parent_idx ON task(parent_task_id) WHERE parent_task_id IS NOT NULL;

CREATE TABLE task_dependency (
  task_id          uuid NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  requires_task_id uuid NOT NULL REFERENCES task(id),
  position         int  NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id, requires_task_id),
  CHECK (task_id <> requires_task_id)
);

CREATE TABLE task_time_entry (
  id         uuid PRIMARY KEY,
  task_id    uuid NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  position   int  NOT NULL,
  entry_date date NOT NULL,
  minutes    int  NOT NULL CHECK (minutes > 0 AND minutes <= 1440),
  note       text NOT NULL DEFAULT '',
  user_id    uuid REFERENCES app_user(id),
  created_by uuid REFERENCES app_user(id)
);
CREATE INDEX task_time_entry_task_idx ON task_time_entry(task_id);
