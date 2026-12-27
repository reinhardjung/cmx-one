-- Gelöscht bleibt gelöscht (Regel 143, Reiny 27.12.2026): Einträge, die CMX One oder die Installation von selbst anlegt,
-- entstehen genau einmal. Hier steht, welche schon einmal da waren; das bleibt auch nach dem Leeren des Papierkorbs.
-- Schlüssel: root-credential, doctor-snippet, own-server, ssh-key:<Fingerabdruck>
CREATE TABLE auto_entry (
  key        text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- bestehende Installationen: alles, was es schon gab, gilt als angelegt (auch wenn es inzwischen gelöscht ist)
INSERT INTO auto_entry (key)
  SELECT 'own-server' FROM server WHERE notes = 'CMX-One-Server dieser Installation' AND created_by IS NULL LIMIT 1;
INSERT INTO auto_entry (key)
  SELECT k FROM unnest(ARRAY['root-credential', 'doctor-snippet']) k
   WHERE EXISTS (SELECT 1 FROM auto_entry WHERE key = 'own-server') AND EXISTS (SELECT 1 FROM app_user WHERE role = 'admin');
INSERT INTO auto_entry (key) SELECT DISTINCT 'ssh-key:' || fingerprint FROM ssh_public_key;

-- Zugänge der Installation im Tresor: Eine gelöschte Notiz hinterlässt nur noch den Vermerk, dass es sie gab. Bisher
-- verhinderte der Fremdschlüssel das Löschen.
ALTER TABLE vault_install_note ALTER COLUMN vault_item_id DROP NOT NULL;
ALTER TABLE vault_install_note DROP CONSTRAINT vault_install_note_vault_item_id_fkey;
ALTER TABLE vault_install_note ADD CONSTRAINT vault_install_note_vault_item_id_fkey
  FOREIGN KEY (vault_item_id) REFERENCES vault_item(id) ON DELETE SET NULL;
