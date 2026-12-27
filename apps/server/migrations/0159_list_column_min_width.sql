-- Spalten in Listen dürfen bis 30 px schmal sein statt 60 (Regel 49, Reiny 27.12.2026); gespeicherte Breiten bleiben
ALTER TABLE user_list_column DROP CONSTRAINT user_list_column_width_px_check;
ALTER TABLE user_list_column ADD CONSTRAINT user_list_column_width_px_check CHECK (width_px BETWEEN 30 AND 800);
