-- Altversion Portal: Kachelgrösse je Übersichtskarte und persönliche Lieblinks
CREATE TABLE user_tile_size (
  user_id  uuid REFERENCES app_user(id) ON DELETE CASCADE,
  tile_key text NOT NULL,
  size     text NOT NULL CHECK (size IN ('small','medium','large')),
  PRIMARY KEY (user_id, tile_key)
);
CREATE TABLE user_favorite_link (
  id        uuid PRIMARY KEY,
  user_id   uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  position  int NOT NULL,
  title     text NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  url       text NOT NULL CHECK (url ~ '^https?://' AND length(url) <= 2000)
);
CREATE INDEX user_favorite_link_user_idx ON user_favorite_link (user_id, position);
