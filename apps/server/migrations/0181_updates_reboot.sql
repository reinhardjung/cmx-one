-- Updates installieren und neu starten (Regel 162, 29.12.2026): eigener CMX-Server über den Reparatur-Dienst, andere Server
-- über den CMX-Zugang. own = der CMX-Server selbst, gemeldet von services/patchmon/alarms.py (dort heisst er oft anders).
ALTER TABLE host_action DROP CONSTRAINT host_action_action_check;
ALTER TABLE host_action ADD CONSTRAINT host_action_action_check CHECK (action IN ('crowdsec_install','crowdsec_start','firewall_enable','wazuh_start','prepare','reboot','updates_reboot','doctor'));
ALTER TABLE server_job DROP CONSTRAINT server_job_action_check;
ALTER TABLE server_job ADD CONSTRAINT server_job_action_check CHECK (action IN ('security_status','containers','container_start','waf_apply','app_version','reboot','updates_reboot'));
DROP INDEX server_job_one_change;
CREATE UNIQUE INDEX server_job_one_change ON server_job (server_id) WHERE state IN ('queued','running') AND action IN ('container_start','waf_apply','reboot','updates_reboot');
ALTER TABLE monitor_patch_host ADD COLUMN own boolean NOT NULL DEFAULT false;
-- Direkt in PatchMon gestartete Updates: welche Läufe schon als Notiz am Server stehen (jeder nur einmal)
CREATE TABLE monitor_patch_run (
  run_id      text PRIMARY KEY CHECK (length(run_id) BETWEEN 1 AND 80),
  server_id   uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  state       text NOT NULL CHECK (state IN ('succeeded','failed','cancelled','unknown_result')),
  finished_at timestamptz NOT NULL
);
CREATE INDEX monitor_patch_run_server ON monitor_patch_run (server_id);
