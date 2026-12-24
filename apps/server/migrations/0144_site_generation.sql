-- Website mit Claude generieren (Reiny 23.12.2026): Beschreibung und Bilder je Instanz, Schritte und offene Platzhalter je Lauf.
CREATE TABLE site_brief (
  instance_id uuid PRIMARY KEY REFERENCES instance (id) ON DELETE CASCADE,
  description text NOT NULL DEFAULT '',
  pages text NOT NULL DEFAULT '',
  style text NOT NULL DEFAULT '',
  language text NOT NULL DEFAULT 'Deutsch (Schweiz)',
  contact text NOT NULL DEFAULT '',
  version int NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES app_user (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE site_brief_image (
  id uuid PRIMARY KEY,
  instance_id uuid NOT NULL REFERENCES instance (id) ON DELETE CASCADE,
  -- NULL = hochgeladen, aber noch nicht mit der Beschreibung gespeichert (wird nach einem Tag entfernt)
  position int,
  name text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  alt text NOT NULL DEFAULT '',
  data bytea NOT NULL CHECK (octet_length(data) <= 5242880),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_brief_image_instance ON site_brief_image (instance_id, position);

CREATE TABLE site_generation_step (
  generation_id uuid NOT NULL REFERENCES site_generation (id) ON DELETE CASCADE,
  position int NOT NULL,
  step text NOT NULL,
  state text NOT NULL CHECK (state IN ('running', 'ok', 'warn', 'fail')),
  msg text NOT NULL DEFAULT '',
  PRIMARY KEY (generation_id, step)
);
CREATE TABLE site_generation_placeholder (
  generation_id uuid NOT NULL REFERENCES site_generation (id) ON DELETE CASCADE,
  position int NOT NULL,
  text text NOT NULL,
  PRIMARY KEY (generation_id, position)
);
