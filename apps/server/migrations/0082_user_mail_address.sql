-- Postfach je CMX-Benutzer (15.12.2026): automatisch angelegte Adresse in Stalwart.
-- Gesetzt = Postfach existiert (angelegt oder übernommen); dann nie ein zweites anlegen, auch wenn der Benutzer
-- die Postfach-Einstellungen im Dashboard später ändert oder trennt.
ALTER TABLE app_user ADD COLUMN mail_address text;
CREATE UNIQUE INDEX app_user_mail_address_idx ON app_user (lower(mail_address)) WHERE mail_address IS NOT NULL;
