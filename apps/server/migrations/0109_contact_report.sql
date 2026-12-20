-- Kundenbericht pro Kontakt (Reiny 20.12.2026): am 25. jedes Monats für den Zeitraum 25. des Vormonats bis 24. ein PDF
-- je Kunde (Websites, Server, Tickets, Stunden, Geräte), abgelegt in Dateien → „Kundenberichte“ und an die
-- Standard-E-Mail des Kontakts gesendet. Eine Zeile je Kontakt und Zeitraum; file_id NULL = keine Daten im Zeitraum.
CREATE TABLE contact_report (
  contact_id    uuid NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  period_start  date NOT NULL,
  file_id       uuid REFERENCES file(id) ON DELETE SET NULL,
  sent_to       text,
  sent_at       timestamptz,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (contact_id, period_start)
);
CREATE INDEX contact_report_period ON contact_report (period_start);
