-- Verträge und Abos (Reiny 20.12.2026): Jahresrabatt bei jährlicher Zahlung – Websites und Concierge 12 für 11
-- (geschenkte Monate), alle anderen Dienste 10 %. Im Vertrag einstellbar, nicht beides zugleich.
ALTER TABLE agreement ADD COLUMN discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 50);
