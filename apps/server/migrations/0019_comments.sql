-- Kommentare an Aufgaben, Tickets und Projekten (Altversion CMX Projects: intern/öffentlich, bearbeiten/löschen mit Audit)
CREATE TABLE record_comment (
  id             uuid PRIMARY KEY,
  entity         text NOT NULL CHECK (entity IN ('task','ticket','project')),
  entity_id      uuid NOT NULL,
  author_user_id uuid REFERENCES app_user(id),
  text           text NOT NULL CHECK (length(btrim(text)) > 0 AND length(text) <= 20000),
  visibility     text NOT NULL DEFAULT 'internal' CHECK (visibility IN ('internal','public')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  edited_at      timestamptz,
  deleted_at     timestamptz
);
CREATE INDEX record_comment_owner_idx ON record_comment(entity, entity_id, created_at) WHERE deleted_at IS NULL;
