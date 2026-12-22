-- Display (Reiny 22.12.2026): Kontakt und Verantwortliche je Bildschirm, beides freiwillig, wie bei Servern
ALTER TABLE display_device
  ADD COLUMN contact_id uuid REFERENCES contact(id),
  ADD COLUMN responsible_user_id uuid REFERENCES app_user(id);
