-- Alarmregeln (Entscheid 13.12.2026): Quelle PatchMon für den Alarm-Eingang und „Systemdokumente“, die CMX selbst
-- im Modul Dateien pflegt (z. B. das PDF „Alarmregeln CMX One“). content_hash = Prüfsumme des Inhalts; ändert er sich,
-- entsteht eine neue Version derselben Datei.
ALTER TABLE alarm_key DROP CONSTRAINT alarm_key_source_check;
ALTER TABLE alarm_key ADD CONSTRAINT alarm_key_source_check CHECK (source IN ('system','uptime-kuma','beszel','wazuh','crowdsec','kopia','cmx-guard','patchmon'));
ALTER TABLE alarm_incident DROP CONSTRAINT alarm_incident_source_check;
ALTER TABLE alarm_incident ADD CONSTRAINT alarm_incident_source_check CHECK (source IN ('system','uptime-kuma','beszel','wazuh','crowdsec','kopia','cmx-guard','patchmon'));

CREATE TABLE system_document (
  key          text PRIMARY KEY CHECK (key ~ '^[a-z0-9-]{1,60}$'),
  file_id      uuid REFERENCES file(id) ON DELETE SET NULL,
  content_hash bytea NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
