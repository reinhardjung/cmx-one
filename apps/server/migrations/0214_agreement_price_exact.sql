-- Jahrespreise gehen selten durch zwölf auf: 1000 im Jahr wären mit Rappen nur 999.96 (Regel 191)
ALTER TABLE agreement_position ALTER COLUMN monthly_price TYPE numeric(16,6);
