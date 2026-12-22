-- Digitale Visitenkarte je Benutzer (22.12.2026, Reiny, Regel 116), Kachel am eigenen Kontakt („Das bin ich“). Ohne Zeile
-- gibt es keine Karte; öffentlich ist sie nur mit enabled und solange Benutzer und Kontakt aktiv und verknüpft sind.
-- Name, Nummern usw. stehen nur im Kontakt; shown sagt, was davon sichtbar ist (feste Namen oder ID des Kanals).
-- contact_id und photo_file_id bewusst ohne Fremdschlüssel: Die Karte bleibt beim Benutzer, auch wenn die Arbeitsdaten
-- unter System → Daten ersetzt werden; gelesen wird immer über user_self_contact.
CREATE TABLE business_card (
  user_id       uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL,
  enabled       boolean NOT NULL DEFAULT false,
  slug          text NOT NULL CONSTRAINT business_card_slug_key UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  shown         text[] NOT NULL DEFAULT '{}',
  color         text NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$'),
  center        text NOT NULL DEFAULT 'photo' CHECK (center IN ('photo','logo','none')),
  photo         bytea,
  photo_file_id uuid,
  version       int NOT NULL DEFAULT 1,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
