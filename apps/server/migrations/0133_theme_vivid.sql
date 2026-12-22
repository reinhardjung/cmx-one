-- Darstellung «Bunt» (22.12.2026): dritte Wahl neben Hell und Dunkel, je Benutzer
ALTER TABLE user_preference DROP CONSTRAINT IF EXISTS user_preference_theme_check;
ALTER TABLE user_preference ADD CONSTRAINT user_preference_theme_check CHECK (theme IN ('light','dark','vivid','system'));
