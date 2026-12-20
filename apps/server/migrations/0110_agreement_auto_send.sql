-- Verträge und Abos (Reiny 20.12.2026): pro Vertrag wählbar, ob der Rechnungslauf die Rechnung gleich per E-Mail
-- versendet (PDF vom Server, Versand über die Belegeinstellungen der zuständigen Person) oder als Entwurf anlegt.
ALTER TABLE agreement ADD COLUMN auto_send boolean NOT NULL DEFAULT false;
