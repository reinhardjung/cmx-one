-- Altversion CMX Projects: Durchlauf- und Wartezeit aus der Statushistorie (getrennt von der erfassten Arbeitszeit)
CREATE TABLE ticket_status_history (
  seq        bigserial PRIMARY KEY,
  ticket_id  uuid NOT NULL REFERENCES ticket(id) ON DELETE CASCADE,
  status     text NOT NULL CHECK (status IN ('open','in_progress','waiting','closed')),
  at         timestamptz NOT NULL DEFAULT now(),
  user_id    uuid REFERENCES app_user(id)
);
CREATE INDEX ticket_status_history_idx ON ticket_status_history (ticket_id, at, seq);
-- Bestand: Eröffnung zum Erstellzeitpunkt, aktueller Status (falls abweichend) zum Zeitpunkt der letzten Änderung
INSERT INTO ticket_status_history (ticket_id, status, at) SELECT id, 'open', created_at FROM ticket;
INSERT INTO ticket_status_history (ticket_id, status, at) SELECT id, status, greatest(updated_at, created_at) FROM ticket WHERE status <> 'open';
