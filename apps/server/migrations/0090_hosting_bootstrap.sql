-- Hosting-Server (Entscheid 16.12.2026): Astro und WordPress auf einem Server. Vorbereitung über das Termix-Plugin
-- (cmx-host-bootstrap.sh), danach nur cmx-instance. Kein Kennwort in der Datenbank: die Erstanmeldung reicht es
-- einmal an Termix durch. Fortschritt je Lauf als Zeilen (keine JSON-Spalten).
CREATE TABLE server_hosting (
  server_id         uuid PRIMARY KEY REFERENCES server(id) ON DELETE CASCADE,
  state             text NOT NULL DEFAULT 'none' CHECK (state IN ('none','running','ready','failed')),
  ipv6_address      inet CHECK (ipv6_address IS NULL OR family(ipv6_address) = 6),
  os                text,
  bootstrap_version text CHECK (bootstrap_version IS NULL OR bootstrap_version ~ '^[0-9A-Za-z.+-]{1,32}$'),
  ready_at          timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE server_capability (
  server_id  uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  capability text NOT NULL CHECK (capability ~ '^[a-z0-9-]{1,40}$'),
  PRIMARY KEY (server_id, capability)
);

CREATE TABLE hosting_run (
  id          uuid PRIMARY KEY,
  server_id   uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  instance_id uuid REFERENCES instance(id) ON DELETE SET NULL,
  kind        text NOT NULL CHECK (kind IN ('bootstrap','create','deploy','rollback','backup','remove')),
  target      text NOT NULL,
  state       text NOT NULL CHECK (state IN ('running','ok','fail','interrupted')),
  error       text,
  actor_id    uuid REFERENCES app_user(id),
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX hosting_run_server_idx ON hosting_run (server_id, started_at DESC);
CREATE INDEX hosting_run_instance_idx ON hosting_run (instance_id, started_at DESC);
-- höchstens ein laufender Auftrag je Server
CREATE UNIQUE INDEX hosting_run_one_running ON hosting_run (server_id) WHERE state = 'running';

CREATE TABLE hosting_run_step (
  run_id   uuid NOT NULL REFERENCES hosting_run(id) ON DELETE CASCADE,
  step     text NOT NULL CHECK (step ~ '^[a-z0-9_]{1,40}$'),
  position int NOT NULL,
  state    text NOT NULL CHECK (state IN ('running','ok','fail','warn')),
  msg      text NOT NULL DEFAULT '' CHECK (length(msg) <= 2000),
  PRIMARY KEY (run_id, step)
);

-- KI darf Entfernen nur anfragen; ein Mensch bestätigt in CMX One
CREATE TABLE instance_removal_request (
  instance_id  uuid PRIMARY KEY REFERENCES instance(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  requested_by uuid REFERENCES app_user(id)
);

-- Setup-Protokoll liegt in Dateien und ist dem Server zugeordnet
CREATE OR REPLACE FUNCTION file_link_target_exists() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  CASE NEW.entity_type
    WHEN 'contact'   THEN SELECT EXISTS (SELECT 1 FROM contact WHERE id = NEW.entity_id) INTO ok;
    WHEN 'article'   THEN SELECT EXISTS (SELECT 1 FROM article WHERE id = NEW.entity_id) INTO ok;
    WHEN 'receipt'   THEN SELECT EXISTS (SELECT 1 FROM receipt WHERE id = NEW.entity_id) INTO ok;
    WHEN 'project'   THEN SELECT EXISTS (SELECT 1 FROM project WHERE id = NEW.entity_id) INTO ok;
    WHEN 'ticket'    THEN SELECT EXISTS (SELECT 1 FROM ticket WHERE id = NEW.entity_id) INTO ok;
    WHEN 'inventory' THEN SELECT EXISTS (SELECT 1 FROM inventory_item WHERE id = NEW.entity_id) INTO ok;
    WHEN 'handover'  THEN SELECT EXISTS (SELECT 1 FROM inventory_handover WHERE id = NEW.entity_id) INTO ok;
    WHEN 'server'    THEN SELECT EXISTS (SELECT 1 FROM server WHERE id = NEW.entity_id) INTO ok;
    ELSE ok := false;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'Dateibezug verweist auf nicht vorhandenen Datensatz % %', NEW.entity_type, NEW.entity_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE file_link DROP CONSTRAINT IF EXISTS file_link_entity_type_check;
ALTER TABLE file_link ADD CONSTRAINT file_link_entity_type_check CHECK (entity_type IN ('contact','article','receipt','project','ticket','inventory','handover','server'));
