-- Backup-Überwachung der Hosting-Server (Reiny 20.12.2026): Stand der täglichen Website-Sicherungen (cmx-backup --status)
-- je Hosting-Server und Website; stündlich über den CMX-Zugang gelesen. Älter als 26 h, fehlend oder fehlgeschlagen
-- → System-Ticket (Alarmregel S3, Vorfall sitebackup:<server>:<domain>).
CREATE TABLE site_backup_check (
  server_id   uuid PRIMARY KEY REFERENCES server(id) ON DELETE CASCADE,
  checked_at  timestamptz,
  error       text CHECK (length(error) <= 500),
  error_at    timestamptz,
  cron        boolean
);

CREATE TABLE site_backup (
  server_id    uuid NOT NULL REFERENCES server(id) ON DELETE CASCADE,
  domain       text NOT NULL CHECK (domain ~ '^[a-z0-9.-]+\.[a-z]{2,63}$' AND length(domain) <= 253),
  type         text NOT NULL CHECK (type IN ('wordpress','astro')),
  count        integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  latest_at    timestamptz,
  bytes        bigint,
  since        timestamptz,
  last_run_at  timestamptz,
  last_ok      boolean,
  last_error   text CHECK (length(last_error) <= 200),
  PRIMARY KEY (server_id, domain)
);
