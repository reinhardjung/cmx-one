-- Digitale Visitenkarte je Benutzer (22.12.2026, Reiny, Regel 116). Ohne Zeile gibt es keine Karte; öffentlich ist sie nur
-- mit enabled und nur, solange der Benutzer aktiv ist. Angaben: NULL = aus Kontakt, Benutzerkonto bzw. eigener Firma.
CREATE TABLE business_card (
  user_id      uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  enabled      boolean NOT NULL DEFAULT false,
  slug         text NOT NULL CONSTRAINT business_card_slug_key UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  first_name   text,
  last_name    text,
  job_title    text,
  company      text,
  phone        text,
  mobile       text,
  email        text,
  website      text,
  street       text,
  postal_code  text,
  city         text,
  country_code text,
  hidden       text[] NOT NULL DEFAULT '{}',
  color        text NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$'),
  center       text NOT NULL DEFAULT 'photo' CHECK (center IN ('photo','logo','none')),
  photo        bytea,
  version      int NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE business_card_link (
  user_id  uuid NOT NULL REFERENCES business_card(user_id) ON DELETE CASCADE,
  position int NOT NULL,
  kind     text NOT NULL,
  url      text NOT NULL,
  PRIMARY KEY (user_id, position)
);
