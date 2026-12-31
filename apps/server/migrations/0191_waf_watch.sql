-- Web-Firewall auswerten und Sicherheitsaufgaben als System-Ticket (31.12.2026, Reiny, Regel 179)
-- Stand je Website: Modus, seit wann er beobachtet wird, letzte gelungene Auswertung, erkannte Angriffe seither
CREATE TABLE waf_site (
  server_id    uuid NOT NULL REFERENCES server (id) ON DELETE CASCADE,
  domain       text NOT NULL,
  mode         text NOT NULL CHECK (mode IN ('detection','blocking')),
  since        timestamptz NOT NULL DEFAULT now(),
  -- Protokoll seither nicht lesbar
  unread_since timestamptz,
  hits         bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (server_id, domain)
);
-- Anfragen, die im Modus „Blockieren“ abgewiesen würden bzw. wurden; Besucher nur als Prüfwert, ohne Inhalte und Parameter
CREATE TABLE waf_hit (
  server_id uuid NOT NULL REFERENCES server (id) ON DELETE CASCADE,
  domain    text NOT NULL,
  tx        text NOT NULL,
  at        timestamptz NOT NULL,
  client    bytea NOT NULL,
  path      text NOT NULL,
  rules     int[] NOT NULL DEFAULT '{}',
  logged_in boolean NOT NULL DEFAULT false,
  same_site boolean NOT NULL DEFAULT false,
  blocked   boolean NOT NULL DEFAULT false,
  paths     int NOT NULL DEFAULT 1,
  PRIMARY KEY (server_id, domain, tx)
);
CREATE INDEX waf_hit_at_idx ON waf_hit (at);
-- bis wohin die Protokolle eines Servers gelesen sind (Uhr des Servers)
ALTER TABLE host_security ADD COLUMN waf_read_at timestamptz;
-- Tickets, die einen Stand mit mehreren Punkten zeigen: schon gemeldete Punkte, Prüfwert des letzten Texts, letzte Benachrichtigung
CREATE TABLE alarm_reported (
  incident_key text PRIMARY KEY,
  items        text[] NOT NULL DEFAULT '{}',
  text_hash    bytea,
  notified_at  timestamptz
);
