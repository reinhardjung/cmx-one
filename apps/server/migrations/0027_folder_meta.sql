-- Altversion CMX Files: Ordner mit eindeutigem Namen je Ebene und Bereich
ALTER TABLE folder ADD COLUMN created_by uuid REFERENCES app_user(id);
ALTER TABLE folder ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE folder ADD CONSTRAINT folder_name_len CHECK (length(name) BETWEEN 1 AND 120);
CREATE UNIQUE INDEX folder_unique_name ON folder (area, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
