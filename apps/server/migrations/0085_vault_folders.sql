-- Tresor-Ordner (15.12.2026): persönliche Ordner wie bei den Dateien; Name mit dem Schlüssel des Besitzers verschlüsselt.
CREATE TABLE vault_folder (
  id            uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  parent_id     uuid REFERENCES vault_folder(id) ON DELETE CASCADE,
  name_enc      bytea NOT NULL,
  version       int NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX vault_folder_owner_idx ON vault_folder (owner_user_id);
-- Ordner löschen: Einträge bleiben erhalten und landen auf der obersten Ebene
ALTER TABLE vault_item ADD COLUMN folder_id uuid REFERENCES vault_folder(id) ON DELETE SET NULL;
CREATE INDEX vault_item_folder_idx ON vault_item (folder_id) WHERE folder_id IS NOT NULL;
