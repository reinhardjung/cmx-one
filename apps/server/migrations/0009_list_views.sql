-- Listenansichten Kanban und Zeitleiste (Gantt) als gespeicherte Benutzerwahl (Designentscheid 30.11.2026)
ALTER TABLE user_list_view DROP CONSTRAINT IF EXISTS user_list_view_view_check;
ALTER TABLE user_list_view ADD CONSTRAINT user_list_view_view_check CHECK (view IN ('list','grid','kanban','timeline'));
