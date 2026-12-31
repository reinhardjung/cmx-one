-- Offene Ports je Server (31.12.2026, Reiny, Regel 184): entschieden (erlauben, schliessen) oder noch offen; ohne Antwort schliesst
-- CMX One einen neuen Port auf seinen eigenen Servern nach 24 Stunden
CREATE TABLE host_port_rule (
  server_id  uuid NOT NULL REFERENCES server (id) ON DELETE CASCADE,
  port       text NOT NULL,
  program    text NOT NULL DEFAULT '',
  state      text NOT NULL CHECK (state IN ('open','allowed','close')),
  -- war schon offen, als CMX One zum ersten Mal nachgesehen hat: wird nie von selbst geschlossen
  known      boolean NOT NULL DEFAULT false,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now(),
  close_at   timestamptz,
  decided_at timestamptz,
  -- leer = CMX One selbst
  decided_by uuid REFERENCES app_user (id) ON DELETE SET NULL,
  -- vom Server bestätigt geschlossen bzw. liess sich nicht schliessen
  applied    boolean NOT NULL DEFAULT false,
  failed     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (server_id, port)
);
-- seit wann der Bestand an offenen Ports bekannt ist (leer = der nächste Lesestand gilt als Bestand)
ALTER TABLE host_security ADD COLUMN ports_known_at timestamptz;
