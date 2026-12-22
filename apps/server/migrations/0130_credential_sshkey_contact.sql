-- Zugangsdaten und SSH-Keys (Reiny 22.12.2026): Kontakt und Verantwortliche je Eintrag, beides freiwillig, wie bei Servern.
-- Reine Zuordnung: Sichtbarkeit und Passwortabruf hängen weiterhin nur an Besitzer, Administration und Freigaben.
ALTER TABLE credential
  ADD COLUMN contact_id uuid REFERENCES contact(id),
  ADD COLUMN responsible_user_id uuid REFERENCES app_user(id);
ALTER TABLE ssh_public_key
  ADD COLUMN contact_id uuid REFERENCES contact(id),
  ADD COLUMN responsible_user_id uuid REFERENCES app_user(id);
