-- Verständliche System-Tickets (Regel 163, 29.12.2026): Rohdaten getrennt vom Tickettext, damit sie weder in Listen noch
-- in Suche und KI landen; Prüfwert des zuletzt von CMX geschriebenen Texts (von Hand Geändertes wird nie überschrieben);
-- Beginn einer Reihe gescheiterter Sicherheitsabfragen (Alarmregel S4).
CREATE TABLE ticket_raw (
  ticket_id uuid PRIMARY KEY REFERENCES ticket(id) ON DELETE CASCADE,
  text      text NOT NULL CHECK (length(text) <= 60000)
);
ALTER TABLE alarm_incident ADD COLUMN ticket_text_hash bytea;
ALTER TABLE host_security ADD COLUMN error_since timestamptz;
