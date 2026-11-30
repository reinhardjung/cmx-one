-- Altversion: Preise inkl. MWST („davon MWST“) und Belegbetrag ohne Positionen
ALTER TABLE receipt ADD COLUMN vat_included boolean NOT NULL DEFAULT false;
ALTER TABLE receipt ADD COLUMN manual_amount numeric(16,2);
