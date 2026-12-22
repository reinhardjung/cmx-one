-- Snippets und Transaktionen auf eigener Seite (Reiny 22.12.2026): Kontakt und Verantwortliche je Eintrag, beides freiwillig.
-- Reine Zuordnung: Rechte und Belegzuordnung bleiben unverändert.
ALTER TABLE snippet
  ADD COLUMN contact_id uuid REFERENCES contact(id),
  ADD COLUMN responsible_user_id uuid REFERENCES app_user(id);
ALTER TABLE payment_transaction
  ADD COLUMN contact_id uuid REFERENCES contact(id),
  ADD COLUMN responsible_user_id uuid REFERENCES app_user(id);
