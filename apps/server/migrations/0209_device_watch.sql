-- Linux-PCs von Kunden überwachen und vom Netz trennen (31.12.2026, Reiny, Regel 189)
CREATE TABLE device_watch (
  item_id         uuid PRIMARY KEY REFERENCES inventory_item (id) ON DELETE CASCADE,
  -- Name des Agenten in Wazuh, aus der Inventarnummer; nur Agenten aus dieser Tabelle bekommen je einen Auftrag
  agent_name      text NOT NULL UNIQUE CHECK (agent_name ~ '^pc-[a-z0-9-]{1,60}$'),
  agent_id        text CHECK (agent_id ~ '^[0-9]{1,8}$'),
  -- einmaliger Link zum Aufnehmen
  link_token      uuid UNIQUE,
  link_expires_at timestamptz,
  -- leer = noch nie aufgenommen
  enrolled_at     timestamptz,
  online          boolean NOT NULL DEFAULT false,
  last_seen       timestamptz,
  -- letzter Auftrag: laufende Nummer, bis der PC sie bestätigt, wird er wiederholt
  wanted          text NOT NULL DEFAULT 'verbinden' CHECK (wanted IN ('trennen','verbinden','entfernen')),
  wanted_nr       integer NOT NULL DEFAULT 0,
  wanted_at       timestamptz,
  wanted_by       uuid REFERENCES app_user (id) ON DELETE SET NULL,
  sent_at         timestamptz,
  -- letzte Meldung des PCs
  reported        text CHECK (reported IN ('verbunden','getrennt','fehler','entfernt')),
  reported_nr     integer NOT NULL DEFAULT 0,
  reported_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- von selbst gesperrte Adressen (viele falsche Anmeldungen in kurzer Zeit)
CREATE TABLE device_block (
  item_id    uuid NOT NULL REFERENCES device_watch (item_id) ON DELETE CASCADE,
  address    inet NOT NULL,
  blocked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, address)
);
