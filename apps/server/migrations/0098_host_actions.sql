-- Reparaturen auf dem eigenen CMX-Server (17.12.2026): Aufträge an den Reparatur-Dienst des Servers
-- (deploy/host-security/cmx-hostsec.sh, systemd cmx-hostsec.path). CMX legt nur den Auftrag ab; Zustand und Ausgabe
-- liest es aus dem Ordner des Dienstes und legt das Ergebnis als Notiz am Server ab.
CREATE TABLE host_action (
  id           uuid PRIMARY KEY,
  server_id    uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  action       text NOT NULL CHECK (action IN ('crowdsec_install','crowdsec_start','firewall_enable','wazuh_start','prepare','reboot','doctor')),
  state        text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','succeeded','failed','unknown_result')),
  exit_code    int,
  output       text NOT NULL DEFAULT '',
  actor_id     uuid REFERENCES app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  finished_at  timestamptz
);
CREATE INDEX host_action_server_idx ON host_action(server_id, created_at DESC);
-- höchstens ein offener Auftrag gleichzeitig (der Dienst nimmt immer nur einen an)
CREATE UNIQUE INDEX host_action_one_open ON host_action(server_id) WHERE state IN ('queued','running');
