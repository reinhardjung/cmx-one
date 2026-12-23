-- WordPress nie uninstalliert im Netz (Reiny 23.12.2026, Regel 81): Benutzername und Kennwort des ersten WordPress-
-- Administrators liegen vor dem Anlegen in den Zugangsdaten der Instanz. admin_confirmed = WordPress läuft damit.
ALTER TABLE wp_site
  ADD COLUMN admin_credential_id uuid REFERENCES credential(id) ON DELETE SET NULL,
  ADD COLUMN admin_confirmed boolean NOT NULL DEFAULT false;
-- Zustand aller WordPress-Instanzen gleich nach dem Update neu lesen: cmx-wp status schliesst dabei nicht installierte
-- Websites und sperrt in bestehenden die Installationsseite.
UPDATE wp_site SET status_due_at = now();
