-- SLA-Uhr nur in Bürozeiten (Reiny 22.12.2026, „so wie es in der Schweiz üblich ist“; ersetzt „rund um die Uhr“).
-- Eine Zeile für die ganze Installation: Arbeitstage (1 = Montag … 7 = Sonntag), Bürozeit, gewählte Feiertage.
CREATE TABLE sla_calendar (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  days smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  start_time text NOT NULL CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text NOT NULL CHECK (end_time ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' AND end_time > start_time),
  holidays text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sla_calendar (days, start_time, end_time, holidays) VALUES
  ('{1,2,3,4,5}', '08:00', '17:00', '{neujahr,berchtoldstag,karfreitag,ostermontag,auffahrt,pfingstmontag,bundesfeiertag,weihnachten,stephanstag}');
