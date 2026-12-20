-- Geräte-Überwachung pro Kunde (Reiny 20.12.2026): CMX übernimmt alle 15 Minuten die Geräte aus FleetDM (nur lesend,
-- API-Benutzer mit Rolle „observer“). Kunde eines Geräts: von Hand zugewiesen (contact_id) oder sonst über die
-- Seriennummer des Inventar-Geräts mit Kunde (inventory_item.serial_number/contact_id), siehe fleet/hosts.ts.
CREATE TABLE fleet_host (
  fleet_id          bigint PRIMARY KEY CHECK (fleet_id > 0),
  name              text NOT NULL DEFAULT '' CHECK (length(name) <= 255),
  platform          text NOT NULL DEFAULT '' CHECK (length(platform) <= 40),
  os_version        text NOT NULL DEFAULT '' CHECK (length(os_version) <= 160),
  hardware_serial   text NOT NULL DEFAULT '' CHECK (length(hardware_serial) <= 120),
  hardware_model    text NOT NULL DEFAULT '' CHECK (length(hardware_model) <= 160),
  status            text NOT NULL DEFAULT 'offline' CHECK (status IN ('online', 'offline')),
  seen_at           timestamptz,
  failing_policies  integer NOT NULL DEFAULT 0 CHECK (failing_policies >= 0),
  -- Anzahl verschiedener CVE in der installierten Software (null = noch nicht ermittelt)
  vulnerabilities   integer CHECK (vulnerabilities >= 0),
  -- von Hand zugewiesener Kunde (geht der Seriennummer vor)
  contact_id        uuid REFERENCES contact(id) ON DELETE SET NULL,
  synced_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fleet_host_contact_idx ON fleet_host(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX fleet_host_serial_idx ON fleet_host(upper(hardware_serial)) WHERE hardware_serial <> '';
CREATE INDEX IF NOT EXISTS inventory_item_serial_idx ON inventory_item(upper(btrim(serial_number))) WHERE serial_number <> '' AND deleted_at IS NULL;

-- Stand des letzten Abgleichs (eine Zeile)
CREATE TABLE fleet_sync (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  synced_at  timestamptz,
  error      text CHECK (error IS NULL OR error IN ('denied', 'unreachable', 'timeout', 'http_error', 'invalid_response'))
);
