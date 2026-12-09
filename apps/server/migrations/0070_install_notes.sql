-- Phase 7 (08.12.2026): Zugänge der Installation (deploy/services/setup.sh) landen als Tresornotizen bei jedem
-- CMX-Administrator. Je Benutzer und Eintrag eine Notiz; der Fingerabdruck erkennt geänderte Zugänge.
CREATE TABLE vault_install_note (
  user_id       uuid NOT NULL REFERENCES app_user(id),
  note_key      text NOT NULL CHECK (note_key ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  vault_item_id uuid NOT NULL REFERENCES vault_item(id),
  digest        text NOT NULL CHECK (length(digest) = 64),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, note_key)
);
