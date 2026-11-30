-- Altversion: Leistung von/bis (service_start/service_end) zusätzlich zum Leistungsmonat
ALTER TABLE receipt ADD COLUMN service_from date;
ALTER TABLE receipt ADD COLUMN service_to date;
ALTER TABLE receipt ADD CONSTRAINT receipt_service_range CHECK (service_from IS NULL OR service_to IS NULL OR service_to >= service_from);
