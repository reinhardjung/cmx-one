-- Original CMX One 1.17.39 (Projekte, ObjectForm): Priorität, geschätzte Arbeitszeit, beteiligte Benutzer
-- und zuständige Pocket-ID-Gruppen (nur Hinweis; Zugriffsrechte bleiben bei den Freigaben).
ALTER TABLE project ADD COLUMN priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent'));
ALTER TABLE project ADD COLUMN estimate_minutes int NOT NULL DEFAULT 0 CHECK (estimate_minutes BETWEEN 0 AND 10000000);

CREATE TABLE project_participant (
  project_id uuid NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES app_user(id),
  position   int  NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_participant_user_idx ON project_participant(user_id);

CREATE TABLE project_responsible_group (
  project_id uuid NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  position   int  NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, name)
);
