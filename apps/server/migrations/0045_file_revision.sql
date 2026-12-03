-- 6.4 Versionen wie Altversion CMX Files (VersionService): eine neue Version ersetzt den Inhalt einer Datei,
-- der bisherige Inhalt bleibt als frühere Version abrufbar und wiederherstellbar. Dateiname, Ablage, Ordner,
-- Tags und Verknüpfungen bleiben unverändert (stabile Datei-ID). Höchstens 20 frühere Versionen je Datei.
ALTER TABLE file ADD COLUMN revision int NOT NULL DEFAULT 1 CHECK (revision >= 1);

CREATE TABLE file_revision (
  file_id     uuid NOT NULL REFERENCES file(id) ON DELETE CASCADE,
  revision    int NOT NULL CHECK (revision >= 1),
  mime_type   text NOT NULL,
  size_bytes  bigint NOT NULL CHECK (size_bytes >= 0),
  sha256      bytea NOT NULL,
  storage_key text NOT NULL UNIQUE,                    -- Ablage im Objektspeicher, nie Pfad aus Benutzereingabe
  created_at  timestamptz NOT NULL,                    -- seit wann dieser Inhalt galt
  created_by  uuid REFERENCES app_user(id),
  replaced_at timestamptz NOT NULL DEFAULT now(),
  replaced_by uuid REFERENCES app_user(id),
  PRIMARY KEY (file_id, revision)
);
