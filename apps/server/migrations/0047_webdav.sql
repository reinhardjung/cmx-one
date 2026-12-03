-- 6.4 WebDAV-Zugang wie Altversion CMX Files (WebDav/*, Accounts::createAppPassword, Locks):
-- Anwendungspasswörter je Benutzer (nur Hash gespeichert, einmal angezeigt), WebDAV-Sperren (Klasse 2, z. B. Finder
-- und Office) und Punktdateien von Betriebssystemen (.DS_Store, ._*) getrennt von der Dateiablage.
CREATE TABLE app_password (
  id           uuid PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  label        text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  token_hash   bytea NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  last_used_ip text
);
CREATE INDEX app_password_user_idx ON app_password (user_id);

CREATE TABLE dav_lock (
  token          uuid PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  area           text NOT NULL CHECK (area IN ('files','images','videos','projects','support','emails','business','office','dms')),
  folder_id      uuid REFERENCES folder(id) ON DELETE CASCADE,
  file_id        uuid REFERENCES file(id) ON DELETE CASCADE,
  depth_infinity boolean NOT NULL,
  exclusive      boolean NOT NULL,
  owner          text NOT NULL DEFAULT '' CHECK (length(owner) <= 2000),
  expires_at     timestamptz NOT NULL,
  CHECK (folder_id IS NULL OR file_id IS NULL)
);
CREATE INDEX dav_lock_file_idx ON dav_lock (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX dav_lock_folder_idx ON dav_lock (folder_id) WHERE folder_id IS NOT NULL;

CREATE TABLE dav_hidden_file (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  area        text NOT NULL CHECK (area IN ('files','images','videos','projects','support','emails','business','office','dms')),
  folder_id   uuid REFERENCES folder(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (name LIKE '.%' AND length(name) BETWEEN 2 AND 255),
  content     bytea NOT NULL CHECK (octet_length(content) <= 1048576),
  modified_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX dav_hidden_file_name ON dav_hidden_file (user_id, area, coalesce(folder_id, '00000000-0000-0000-0000-000000000000'::uuid), name);
