-- Altversion: Kontaktstufen mit Beschreibung (nur Kontaktstufen, höchstens 4000 Zeichen)
ALTER TABLE lookup_value ADD COLUMN description text NOT NULL DEFAULT ''
  CHECK (length(description) <= 4000 AND (type = 'contact.level' OR description = ''));
