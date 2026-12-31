-- Virenschutz (Regel 188): warum der Virenscan einer WordPress-Website ausgelassen wurde (leer = gelaufen)
ALTER TABLE wp_scan ADD COLUMN clamav_note text NOT NULL DEFAULT '';
