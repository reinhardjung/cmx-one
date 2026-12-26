-- Website exportieren und importieren (Reiny 26.12.2026, Regel 134)
ALTER TABLE hosting_run DROP CONSTRAINT IF EXISTS hosting_run_kind_check;
ALTER TABLE hosting_run ADD CONSTRAINT hosting_run_kind_check CHECK (kind IN ('bootstrap','create','deploy','promote','rollback','backup','remove','agents','export'));
-- Eine Zeile je Export-Datei bzw. hochgeladener Datei. Die Datei selbst (immer verschlüsselt) liegt unter
-- <Speicher>/site-transfer/<id> und verschwindet nach dem Import bzw. nach Ablauf.
CREATE TABLE site_transfer (
  id           uuid PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('export','import')),
  -- Export: die Website; Import: die neu angelegte Instanz (leer, solange nur hochgeladen)
  instance_id  uuid REFERENCES instance(id) ON DELETE CASCADE,
  -- Export: running → ready | failed; Import: uploaded → pending → done | expired
  state        text NOT NULL CHECK (state IN ('running','ready','failed','uploaded','pending','done','expired')),
  step         text NOT NULL DEFAULT '',
  error        text,
  file_name    text NOT NULL DEFAULT '',
  bytes        bigint NOT NULL DEFAULT 0,
  -- Import: Schlüssel der Datei (aus dem Kennwort abgeleitet), mit dem Installationsschlüssel verschlüsselt
  file_key     bytea,
  created_by   uuid REFERENCES app_user(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX site_transfer_instance ON site_transfer (instance_id);
CREATE UNIQUE INDEX site_transfer_pending ON site_transfer (instance_id) WHERE kind = 'import' AND state = 'pending';
