-- Bereich Monitoring: letzter Stand der PatchMon-Hosts (gemeldet von services/patchmon/alarms.py alle 15 Minuten).
-- Ersetzt bei jeder Meldung vollständig; nur Anzeige, keine Alarme (die kommen als Ereignisse über alarm_incident).
CREATE TABLE monitor_patch_host (
  host_id        text PRIMARY KEY CHECK (length(host_id) BETWEEN 1 AND 80),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  os             text NOT NULL DEFAULT '' CHECK (length(os) <= 120),
  updates        int CHECK (updates >= 0),
  security       int CHECK (security >= 0),
  reboot         boolean,
  last_seen      timestamptz,
  security_since timestamptz,
  reported_at    timestamptz NOT NULL DEFAULT now()
);
