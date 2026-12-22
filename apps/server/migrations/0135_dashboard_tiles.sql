-- Freigegebene Kacheln (display_tile.dashboard) je Dashboard, von jeder Person selbst gewählt (Regel 112)
CREATE TABLE user_dashboard_tile (
  user_id  uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  board    text NOT NULL,
  tile_id  uuid NOT NULL REFERENCES display_tile(id) ON DELETE CASCADE,
  position int NOT NULL,
  PRIMARY KEY (user_id, board, tile_id)
);
CREATE INDEX user_dashboard_tile_tile_idx ON user_dashboard_tile (tile_id);
