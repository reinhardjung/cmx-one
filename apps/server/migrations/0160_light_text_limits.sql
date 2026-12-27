-- Einfacher Editor überall (Reiny 27.12.2026, Regel 102): Text der Kachel und Zeile auf dem Empfangsbildschirm dürfen
-- formatiert sein. Gezählt wird weiterhin der lesbare Text (400 bzw. 160 Zeichen); hier Platz für die Formatierung.
ALTER TABLE display_tile DROP CONSTRAINT display_tile_text_check;
ALTER TABLE display_tile ADD CONSTRAINT display_tile_text_check CHECK (length(text) <= 2000);
ALTER TABLE display_device DROP CONSTRAINT display_device_line_check;
ALTER TABLE display_device ADD CONSTRAINT display_device_line_check CHECK (length(line) <= 800);
