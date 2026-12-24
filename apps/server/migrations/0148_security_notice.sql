-- Aktuelle Warnungen des BACS (24.12.2026, Regel 126): nur Titel, Datum und Link der Meldungen auf bacs.admin.ch,
-- einmal am Tag gelesen und 90 Tage behalten. Keine Texte und Bilder (Urheberrecht des Bundes).
CREATE TABLE security_notice (
  url          text PRIMARY KEY CHECK (url LIKE 'https://www.bacs.admin.ch/%'),
  -- warning = „Aktuelle Vorfälle“, weekly = „Wochenrückblicke“
  kind         text NOT NULL CHECK (kind IN ('warning','weekly')),
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  published_on date NOT NULL
);
CREATE INDEX security_notice_published_idx ON security_notice (published_on DESC);

-- letzter Abruf je Liste; ok_at = zuletzt Meldungen gefunden
CREATE TABLE security_notice_check (
  kind       text PRIMARY KEY CHECK (kind IN ('warning','weekly')),
  checked_at timestamptz NOT NULL,
  ok_at      timestamptz
);

-- Abschnitt „Aktuelle Warnungen“ im Kundenbericht, Vorgabe aus
ALTER TABLE contact_report_setting ADD COLUMN warnings boolean NOT NULL DEFAULT false;
