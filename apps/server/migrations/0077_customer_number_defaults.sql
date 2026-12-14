-- Kundennummer (Entscheid 14.12.2026): vorhandene Kontakte ohne Nummer erhalten „KD-{YYMMDD}-{HHMMSS}“ nach ihrem
-- Erstellungszeitpunkt (Schweizer Zeit); neue Kontakte bekommen sie beim Anlegen. Überschreibbar.
UPDATE contact
   SET customer_number = 'KD-' || to_char(created_at AT TIME ZONE 'Europe/Zurich', 'YYMMDD-HH24MISS')
 WHERE trim(customer_number) = '';
