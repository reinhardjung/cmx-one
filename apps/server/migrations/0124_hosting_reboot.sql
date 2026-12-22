-- Hosting-Server neu starten (Reiny 22.12.2026): Neustart über den CMX-Zugang (Serverauftrag „reboot“). Der Auftrag in
-- host_action zeigt auf den Serverauftrag; ohne job_id gehört er dem Reparatur-Dienst des eigenen CMX-Servers.
-- boot_id = Boot-Kennung vor dem Neustart: Erst eine andere Kennung belegt, dass der Server neu gestartet ist.
ALTER TABLE server_job DROP CONSTRAINT server_job_action_check;
ALTER TABLE server_job ADD CONSTRAINT server_job_action_check CHECK (action IN ('security_status','containers','container_start','waf_apply','app_version','reboot'));
DROP INDEX server_job_one_change;
CREATE UNIQUE INDEX server_job_one_change ON server_job (server_id) WHERE state IN ('queued','running') AND action IN ('container_start','waf_apply','reboot');
ALTER TABLE host_action ADD COLUMN job_id uuid REFERENCES server_job(id) ON DELETE CASCADE;
ALTER TABLE host_action ADD COLUMN boot_id text CHECK (boot_id ~ '^[0-9a-f-]{36}$');

-- Ausfallmeldungen eines Servers, der gerade neu startet: zurückgehalten und nur gemeldet, wenn sie danach noch bestehen
CREATE TABLE alarm_held (
  source       text NOT NULL,
  incident_key text NOT NULL,
  server_id    uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  event_id     text NOT NULL,
  resource     text NOT NULL,
  summary      text NOT NULL,
  message      text NOT NULL,
  occurred_at  bigint NOT NULL,
  severity     text NOT NULL,
  priority     text NOT NULL,
  channels     text[] NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, incident_key)
);
