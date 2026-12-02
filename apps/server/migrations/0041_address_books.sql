-- 1.12 Adressbücher (Global/Team/Privat) und Abgleich mit Stalwart (CardDAV, RFC 6352).
-- Jeder Kontakt gehört zu genau einem Adressbuch; das Buch bestimmt, wer ihn sieht.
-- Bestehende Kontakte landen im Firmenadressbuch (global, wie bisher für alle mit Kontaktrecht sichtbar).

CREATE TABLE address_book (
  id            uuid PRIMARY KEY,
  version       int NOT NULL DEFAULT 1,
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  kind          text NOT NULL CHECK (kind IN ('global', 'team', 'private')),
  group_id      uuid REFERENCES lookup_value(id) ON DELETE RESTRICT,   -- Team: organisatorische Gruppe
  owner_user_id uuid REFERENCES app_user(id) ON DELETE RESTRICT,       -- Privat: Eigentümer
  is_default    boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'team') = (group_id IS NOT NULL)),
  CHECK ((kind = 'private') = (owner_user_id IS NOT NULL)),
  CHECK (NOT is_default OR kind = 'global')
);
CREATE UNIQUE INDEX address_book_default_key ON address_book (is_default) WHERE is_default;
CREATE INDEX address_book_owner_idx ON address_book (owner_user_id) WHERE owner_user_id IS NOT NULL;

INSERT INTO address_book (id, name, kind, is_default) VALUES ('00000000-0000-4000-8000-0000000ab001', 'Firmenadressbuch', 'global', true);

ALTER TABLE contact ADD COLUMN address_book_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-0000000ab001' REFERENCES address_book(id) ON DELETE RESTRICT;
CREATE INDEX contact_address_book_idx ON contact (address_book_id);

/* Sichtbarkeit eines Buchs: Global für alle mit Kontaktrecht, Team für Gruppenmitglieder und Administration,
   Privat ausschliesslich für den Eigentümer – auch die Administration sieht private Kontakte nicht. */
CREATE FUNCTION book_visible(p_book uuid, p_uid uuid, p_admin boolean) RETURNS boolean STABLE LANGUAGE sql AS $$
  SELECT EXISTS (
    SELECT 1 FROM address_book b
     WHERE b.id = p_book
       AND (b.kind = 'global'
         OR (b.kind = 'private' AND b.owner_user_id = p_uid)
         OR (b.kind = 'team' AND (p_admin OR EXISTS (SELECT 1 FROM project_group_member m WHERE m.group_id = b.group_id AND m.user_id = p_uid))))
  ) $$;

-- ---------------------------------------------------------------- Abgleich mit Stalwart (je Buch höchstens eine Sammlung)
CREATE TABLE address_book_sync (
  book_id         uuid PRIMARY KEY REFERENCES address_book(id) ON DELETE CASCADE,
  enabled         boolean NOT NULL DEFAULT false,
  url             text NOT NULL CHECK (length(url) <= 500),
  username        text NOT NULL CHECK (length(username) <= 200),
  password        bytea,                                   -- verschlüsselt (Instanzschlüssel, an Buch gebunden)
  run_as          uuid NOT NULL REFERENCES app_user(id),   -- wer den Abgleich eingerichtet hat (Änderungen laufen in seinem Namen)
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

/* Bindung Kontakt ↔ Karte. Ohne Fremdschlüssel auf contact: nach endgültigem Löschen bleibt die Bindung,
   damit die Löschung noch an Stalwart weitergegeben werden kann. fingerprint = gemeinsamer Inhalt beim letzten
   Abgleich (syncCanonical); daran erkennt der Abgleich, welche Seite sich geändert hat. */
CREATE TABLE contact_sync (
  book_id        uuid NOT NULL REFERENCES address_book(id) ON DELETE CASCADE,
  contact_id     uuid NOT NULL,
  href           text NOT NULL,
  uid            text NOT NULL,
  etag           text,                                     -- NULL = Karte muss (wieder) angelegt werden
  fingerprint    text NOT NULL DEFAULT '',
  remote_card    text,                                     -- letzte Karte aus Stalwart (fremde Eigenschaften bleiben erhalten)
  state          text NOT NULL DEFAULT 'synced' CHECK (state IN ('synced', 'pending', 'conflict', 'failed')),
  conflict_kind  text CHECK (conflict_kind IN ('changed', 'remote_deleted', 'local_deleted')),
  conflict_etag  text,
  conflict_card  text,                                     -- Stalwart-Stand zum Konfliktzeitpunkt (vCard)
  conflict_local text,                                     -- CMX-Stand zum Konfliktzeitpunkt (vCard)
  conflict_at    timestamptz,
  error          text,
  synced_at      timestamptz,
  PRIMARY KEY (book_id, contact_id),
  UNIQUE (book_id, href),
  CHECK ((state = 'conflict') = (conflict_kind IS NOT NULL))
);
CREATE INDEX contact_sync_contact_idx ON contact_sync (contact_id);
