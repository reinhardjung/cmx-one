-- Bildschirme direkt in CMX (Reiny 20.12.2026, ScreenTinker entfällt): Geräte (Raspberry Pi, TV-Browser) melden sich
-- mit einem 6-stelligen Code an. Das Gerät behält ein zufälliges Geheimnis; CMX speichert nur dessen SHA-256.
CREATE TABLE display_pairing (
  code         text PRIMARY KEY CHECK (code ~ '^[0-9]{6}$'),
  secret_hash  text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE display_device (
  id            uuid PRIMARY KEY,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  screen        text NOT NULL CHECK (screen ~ '^[a-z-]{1,40}$'),
  -- Empfang: Begrüssung, Zeile darunter, Gäste-WLAN (als QR-Code auf dem Bildschirm)
  greeting      text NOT NULL DEFAULT 'Willkommen' CHECK (length(greeting) <= 80),
  line          text NOT NULL DEFAULT '' CHECK (length(line) <= 160),
  wifi_ssid     text NOT NULL DEFAULT '' CHECK (length(wifi_ssid) <= 32),
  wifi_password text NOT NULL DEFAULT '' CHECK (length(wifi_password) <= 63),
  wifi_show_password boolean NOT NULL DEFAULT false,
  secret_hash   text NOT NULL UNIQUE,
  -- „Neu laden“: die Anzeige lädt neu, sobald sich dieser Wert ändert
  reload_token  text NOT NULL DEFAULT '',
  last_seen_at  timestamptz,
  user_agent    text NOT NULL DEFAULT '' CHECK (length(user_agent) <= 200),
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  version       integer NOT NULL DEFAULT 1
);

-- Tickets-Bildschirm: gewählte Ticketgruppen (keine = alle)
CREATE TABLE display_device_ticket_group (
  device_id  uuid NOT NULL REFERENCES display_device(id) ON DELETE CASCADE,
  group_id   uuid NOT NULL REFERENCES lookup_value(id) ON DELETE CASCADE,
  PRIMARY KEY (device_id, group_id)
);
