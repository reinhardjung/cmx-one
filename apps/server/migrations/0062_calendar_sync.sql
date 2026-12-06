-- Phase 6 (G25): persönlicher Abgleich der Termine mit dem eigenen Stalwart-Kalender (CalDAV, RFC 4791).
-- Je Benutzer höchstens ein Kalender. Abgeglichen werden die Termine, an denen der Benutzer teilnimmt.

CREATE TABLE calendar_sync (
  user_id         uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  enabled         boolean NOT NULL DEFAULT false,
  url             text NOT NULL CHECK (length(url) <= 500),
  username        text NOT NULL CHECK (length(username) <= 200),
  password        bytea,                                   -- verschlüsselt (Instanzschlüssel, an Benutzer gebunden)
  state           text NOT NULL DEFAULT 'never' CHECK (state IN ('never', 'running', 'ok', 'error')),
  lease_until     timestamptz,
  last_run_at     timestamptz,
  last_success_at timestamptz,
  last_error      text NOT NULL DEFAULT '',
  last_pulled     int NOT NULL DEFAULT 0,
  last_pushed     int NOT NULL DEFAULT 0,
  last_deleted    int NOT NULL DEFAULT 0,
  last_conflicts  int NOT NULL DEFAULT 0,
  last_failed     int NOT NULL DEFAULT 0,
  last_message    text NOT NULL DEFAULT '',
  updated_at      timestamptz NOT NULL DEFAULT now()
);

/* Bindung Termin ↔ Kalendereintrag je Benutzer. Ohne Fremdschlüssel auf appointment: nach endgültigem Löschen
   bleibt die Bindung, damit die Löschung noch an den Kalender weitergegeben werden kann. fingerprint = gemeinsamer
   Inhalt beim letzten Abgleich (eventCanonical); daran erkennt der Abgleich, welche Seite sich geändert hat. */
CREATE TABLE appointment_sync (
  user_id        uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  appointment_id uuid NOT NULL,
  href           text NOT NULL,
  uid            text NOT NULL,
  etag           text,                                     -- NULL = Eintrag muss (wieder) angelegt werden
  fingerprint    text NOT NULL DEFAULT '',
  remote_ics     text,                                     -- letzter Stand aus Stalwart (fremde Angaben bleiben erhalten)
  state          text NOT NULL DEFAULT 'synced' CHECK (state IN ('synced', 'pending', 'conflict', 'failed')),
  conflict_kind  text CHECK (conflict_kind IN ('changed', 'remote_deleted', 'local_deleted')),
  conflict_etag  text,
  conflict_ics   text,                                     -- Kalender-Stand zum Konfliktzeitpunkt
  conflict_local text,                                     -- CMX-Stand zum Konfliktzeitpunkt
  conflict_at    timestamptz,
  error          text,
  synced_at      timestamptz,
  PRIMARY KEY (user_id, appointment_id),
  UNIQUE (user_id, href),
  CHECK ((state = 'conflict') = (conflict_kind IS NOT NULL))
);
CREATE INDEX appointment_sync_appointment_idx ON appointment_sync (appointment_id);

/* Einträge im Kalender, die nicht übernommen werden (Serientermine, ungültig, älter als das Zeitfenster,
   Termin aus CMX, an dem der Benutzer nicht mehr teilnimmt).
   Mit ETag: ändert sich der Eintrag, wird er neu beurteilt. */
CREATE TABLE calendar_sync_skip (
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  href    text NOT NULL,
  etag    text NOT NULL,
  reason  text NOT NULL CHECK (reason IN ('recurring', 'invalid', 'old', 'orphan')),
  PRIMARY KEY (user_id, href)
);

-- UID eines aus dem Kalender übernommenen Termins: erneute Einrichtung ordnet wieder zu statt doppelt anzulegen
-- (in CMX angelegte Termine tragen im Kalender die UID urn:uuid:<Termin>)
ALTER TABLE appointment ADD COLUMN ical_uid text CHECK (ical_uid IS NULL OR length(ical_uid) <= 500);
CREATE INDEX appointment_ical_uid_idx ON appointment (ical_uid) WHERE ical_uid IS NOT NULL;
