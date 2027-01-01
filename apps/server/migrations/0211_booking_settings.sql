-- Terminbuchung durch Kunden (Reiny 1.1.2027, Regel 190), Teil 1: was und wann buchbar ist.
-- Artikel (nur Dienstleistungen): booking_minutes = Kunde wählt dafür einen Termin dieser Dauer, booking_meet = als
-- Online-Meeting (Meet-Link mit der Terminbestätigung), booking_open = auch ohne Kauf über den Link buchbar.
ALTER TABLE article ADD COLUMN booking_minutes integer CHECK (booking_minutes BETWEEN 5 AND 480);
ALTER TABLE article ADD COLUMN booking_meet boolean NOT NULL DEFAULT false;
ALTER TABLE article ADD COLUMN booking_open boolean NOT NULL DEFAULT false;
-- wer die Dienstleistung anbietet; nur bei diesen Personen sehen Kunden freie Zeiten
CREATE TABLE article_booking_user (
  article_id uuid NOT NULL REFERENCES article(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  PRIMARY KEY (article_id, user_id)
);
CREATE INDEX article_booking_user_user ON article_booking_user (user_id);
-- je Variante abweichend; ohne Zeilen gelten die Personen des Artikels
CREATE TABLE article_variant_booking_user (
  id uuid PRIMARY KEY,
  variant_id uuid NOT NULL REFERENCES article_variant(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  UNIQUE (variant_id, user_id)
);
CREATE INDEX article_variant_booking_user_user ON article_variant_booking_user (user_id);
-- Zuschlag je Mitarbeiter auf alle Dienstleistungen mit Termin: Prozentsatz oder Betrag je Termin. Keine Zeile = normaler Preis
CREATE TABLE booking_surcharge (
  user_id uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  percent numeric(6,2) CHECK (percent > 0),
  amount numeric(12,2) CHECK (amount > 0),
  CHECK (num_nonnulls(percent, amount) = 1)
);

-- Serientermine aus dem eigenen Kalender werden nicht als Termine übernommen, zählen aber als belegt: nur Zeitangaben, nie
-- Titel oder Orte. Schon übersprungene Serien beim nächsten Abgleich noch einmal lesen.
ALTER TABLE calendar_sync_skip ADD COLUMN busy_ics text NOT NULL DEFAULT '';
DELETE FROM calendar_sync_skip WHERE reason = 'recurring';

-- buchbare Zeiten je Benutzer
CREATE TABLE booking_settings (
  user_id uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  lead_hours integer NOT NULL DEFAULT 24 CHECK (lead_hours BETWEEN 0 AND 720),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE booking_hours (
  user_id uuid NOT NULL REFERENCES booking_settings(user_id) ON DELETE CASCADE,
  day smallint NOT NULL CHECK (day BETWEEN 1 AND 7),
  start_time time NOT NULL,
  end_time time NOT NULL,
  PRIMARY KEY (user_id, day, start_time),
  CHECK (start_time < end_time)
);
-- weitere Kalender (Freigabe-Adresse, z. B. privat): Adresse verschlüsselt, vom Inhalt nur die Zeitangaben
CREATE TABLE booking_calendar (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES booking_settings(user_id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  label text NOT NULL,
  host text NOT NULL,
  url bytea NOT NULL,
  busy_ics text NOT NULL DEFAULT '',
  last_run_at timestamptz,
  last_success_at timestamptz,
  error text
);
CREATE INDEX booking_calendar_user ON booking_calendar (user_id);
