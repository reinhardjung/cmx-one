-- Installierte Version einer Instanz automatisch vom Server lesen (Reiny 19.12.2026): Serverauftrag „app_version“
-- über den CMX-Zugang, einmal täglich je Instanz mit Installationspfad.
ALTER TABLE server_job DROP CONSTRAINT server_job_action_check;
ALTER TABLE server_job ADD CONSTRAINT server_job_action_check CHECK (action IN ('security_status','containers','container_start','waf_apply','app_version'));
ALTER TABLE instance ADD COLUMN app_version_checked_at timestamptz;
