-- SMTP pro Instanz (Reiny 20.12.2026, Regel 91): Der Versandweg in website_form gilt jetzt für Astro-Formulare UND für den
-- Mailversand von WordPress (wp_mail über die hinterlegten Zugangsdaten, ohne SMTP-Plugin). Darum hängt die Zeile an der
-- Instanz statt an der Website. Dazu der Absendername (leer = Name der Instanz).
ALTER TABLE website_form DROP CONSTRAINT website_form_instance_id_fkey;
ALTER TABLE website_form ADD CONSTRAINT website_form_instance_id_fkey FOREIGN KEY (instance_id) REFERENCES instance(id) ON DELETE CASCADE;
ALTER TABLE website_form ADD COLUMN from_name text NOT NULL DEFAULT '' CHECK (length(from_name) <= 100);
