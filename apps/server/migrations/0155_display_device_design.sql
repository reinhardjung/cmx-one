-- Hell oder Dunkel gilt je Display statt je Vorlage (Regel 113, Reiny 25.12.2026), auch für feste Bildschirme.
-- Bestehende Displays übernehmen das Design ihrer ersten Vorlage; feste Bildschirme waren immer dunkel.
ALTER TABLE display_device ADD COLUMN design text NOT NULL DEFAULT 'dark' CHECK (design IN ('dark','light'));
UPDATE display_device d SET design = t.design
  FROM display_device_template p JOIN display_template t ON t.id = p.template_id
 WHERE p.device_id = d.id AND d.screen = 'vorlagen'
   AND p.position = (SELECT min(x.position) FROM display_device_template x WHERE x.device_id = d.id);
ALTER TABLE display_template DROP COLUMN design;
-- Laufende Anzeigen laden sich einmal neu, damit sie das Design des Displays kennen
UPDATE display_device SET reload_token = md5(random()::text || id::text);
-- Vorgabe im Wechsel: 1 Minute; gespeicherte Zeiten bleiben
ALTER TABLE display_device_template ALTER COLUMN seconds SET DEFAULT 60;
