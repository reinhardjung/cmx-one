-- Logo der Hauptdomain (23.12.2026, Reiny, Regel 120): zuletzt auf https://<Domain>/ gefundenes Logo, das Website-Symbol
-- und das daraus gezeichnete Vorschaubild für weitergeleitete Links. Kein Eintrag = Aussehen wie bisher.
CREATE TABLE site_logo (
  kind          text PRIMARY KEY CHECK (kind IN ('logo','icon','preview')),
  mime_type     text NOT NULL CHECK (mime_type IN ('image/png','image/jpeg','image/webp','image/gif','image/svg+xml')),
  width         real NOT NULL CHECK (width > 0),
  height        real NOT NULL CHECK (height > 0),
  content       bytea NOT NULL,
  -- Prüfsumme des Logos; beim Vorschaubild die des Logos, aus dem es gezeichnet ist
  source_sha256 text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
