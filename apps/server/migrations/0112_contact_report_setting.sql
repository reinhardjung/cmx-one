-- Kundenbericht am Kontakt aktivierbar, Abschnitte wählbar (Reiny 20.12.2026). Ohne Zeile bzw. enabled = false erstellt
-- der Lauf am 25. keinen Bericht. Der Knopf „Kundenbericht als PDF“ nutzt die gewählten Abschnitte (ohne Zeile: alle).
CREATE TABLE contact_report_setting (
  contact_id  uuid PRIMARY KEY REFERENCES contact(id) ON DELETE CASCADE,
  enabled     boolean NOT NULL DEFAULT false,
  websites    boolean NOT NULL DEFAULT true,
  servers     boolean NOT NULL DEFAULT true,
  tickets     boolean NOT NULL DEFAULT true,
  hours       boolean NOT NULL DEFAULT true,
  devices     boolean NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES app_user(id) ON DELETE SET NULL
);
