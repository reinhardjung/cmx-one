-- G32: Ticket kann einen betroffenen Server nennen (Server-Editor zeigt seine Tickets)
ALTER TABLE ticket ADD COLUMN server_id uuid REFERENCES server(id) ON DELETE SET NULL;
CREATE INDEX ticket_server_idx ON ticket (server_id) WHERE server_id IS NOT NULL;
