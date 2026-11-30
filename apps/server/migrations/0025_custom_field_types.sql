-- Altversion: Zusatzfeld-Typen Ganzzahl und geschützter Wert (verschlüsselt gespeichert, nur mit Berechtigung lesbar)
ALTER TABLE custom_field_definition DROP CONSTRAINT custom_field_definition_type_check;
ALTER TABLE custom_field_definition ADD CONSTRAINT custom_field_definition_type_check CHECK (type IN ('text','number','integer','date','checkbox','secret'));
ALTER TABLE custom_field_value ADD COLUMN value_enc bytea;
