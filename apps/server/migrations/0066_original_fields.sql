-- Original CMX One 1.17.39: übrige Felder der Listen und Masken (Entscheid 07.12.2026 „alles komplett fertig“).
-- Tickets: Fälligkeit
ALTER TABLE ticket ADD COLUMN due_date date;

-- Aufgaben: geschätzte Arbeitszeit, beteiligte Benutzer, zuständige Pocket-ID-Gruppen (nur Hinweis, Rechte über Freigaben)
ALTER TABLE task ADD COLUMN estimate_minutes int NOT NULL DEFAULT 0 CHECK (estimate_minutes BETWEEN 0 AND 10000000);
CREATE TABLE task_participant (
  task_id  uuid NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES app_user(id),
  position int  NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id, user_id)
);
CREATE INDEX task_participant_user_idx ON task_participant(user_id);
CREATE TABLE task_responsible_group (
  task_id  uuid NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  name     text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  position int  NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id, name)
);

-- Server: Provider und Tags
ALTER TABLE server ADD COLUMN provider text NOT NULL DEFAULT '';
CREATE TABLE server_tag (
  server_id uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  tag       text NOT NULL CHECK (length(tag) BETWEEN 1 AND 200),
  position  int  NOT NULL DEFAULT 0,
  PRIMARY KEY (server_id, tag)
);

-- Instanzen: URL und Tags (WordPress-/PHP-Version und Plugins kommen als Messwerte aus der WordPress-Anbindung)
ALTER TABLE instance ADD COLUMN url text NOT NULL DEFAULT '';
CREATE TABLE instance_tag (
  instance_id uuid NOT NULL REFERENCES instance(id) ON DELETE CASCADE,
  tag         text NOT NULL CHECK (length(tag) BETWEEN 1 AND 200),
  position    int  NOT NULL DEFAULT 0,
  PRIMARY KEY (instance_id, tag)
);

-- Transaktionen: Valutadatum und Verwendungszweck
ALTER TABLE payment_transaction ADD COLUMN value_date date;
ALTER TABLE payment_transaction ADD COLUMN purpose text NOT NULL DEFAULT '';
