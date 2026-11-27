-- =====================================================================================
-- 0005_vault_credentials – Tresor und Zugangsdaten (Entscheidungen O10/O14, 27.11.2026)
-- Serverseitige Verschlüsselung im Ruhezustand: Datenschlüssel je Benutzer (AES-256-GCM),
-- verpackt mit dem Instanzschlüssel, der NICHT in der Datenbank liegt. Jeder Chiffretext ist per AAD
-- an Tabelle, Spalte und Datensatz gebunden. Klartext nur für Metadaten, die zum Auflisten nötig sind.
-- =====================================================================================

CREATE TABLE user_key (
  user_id     uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE RESTRICT,
  wrapped_key bytea NOT NULL,
  key_version int   NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Persönlicher Tresor: Notizen und Dateien
CREATE TABLE vault_item (
  id            uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES app_user(id),
  kind          text NOT NULL CHECK (kind IN ('note','file')),
  title_enc     bytea NOT NULL,
  body_enc      bytea,                                  -- Notiztext
  storage_key   text UNIQUE,                            -- verschlüsselter Dateiinhalt im Objektspeicher
  mime_type     text,
  size_bytes    bigint CHECK (size_bytes >= 0),
  version       int NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CHECK ((kind = 'note' AND body_enc IS NOT NULL AND storage_key IS NULL) OR (kind = 'file' AND storage_key IS NOT NULL AND body_enc IS NULL))
);
CREATE INDEX vault_item_owner_idx ON vault_item (owner_user_id) WHERE deleted_at IS NULL;

-- Zugangsdaten zu Servern/Instanzen
CREATE TABLE credential (
  id             uuid PRIMARY KEY,
  owner_user_id  uuid NOT NULL REFERENCES app_user(id),
  title          text NOT NULL CHECK (length(trim(title)) > 0),
  server_id      uuid REFERENCES server(id),
  instance_id    uuid REFERENCES instance(id),
  username_enc   bytea,
  password_enc   bytea,
  address_enc    bytea,
  notes_enc      bytea,
  port           int CHECK (port BETWEEN 1 AND 65535),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE INDEX credential_owner_idx ON credential (owner_user_id);
CREATE INDEX credential_server_idx ON credential (server_id);

-- Gezielte Freigaben (nur Lesen)
CREATE TABLE credential_share (
  credential_id uuid NOT NULL REFERENCES credential(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES app_user(id),
  PRIMARY KEY (credential_id, user_id)
);
CREATE INDEX credential_share_user_idx ON credential_share (user_id);

-- Lesezugriffe auf geheime Daten (Tresor/Zugangsdaten) werden als 'access' protokolliert
ALTER TABLE audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN ('create','update','delete','restore','archive','login','logout','export','import','access'));
