-- Kontaktbild (Altversion: „Kontaktbild“ für Personen und Organisationen), getrennt vom Briefkopf-Logo.
ALTER TABLE contact ADD COLUMN photo_file_id uuid REFERENCES file(id);
