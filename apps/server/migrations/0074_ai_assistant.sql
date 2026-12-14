-- KI-Assistent (14.12.2026): Qwen als Hauptclient in CMX One. Gespräche je Benutzer; Nachrichten, Werkzeug-Ergebnisse und
-- Vorschläge mit Freigabe getrennt gespeichert. Werkzeug-Argumente als Text (keine JSON-Spalten, ADR-04).
CREATE TABLE ai_chat (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  title      text NOT NULL,
  state      text NOT NULL DEFAULT 'idle' CHECK (state IN ('idle','running','waiting','failed')),
  model      text NOT NULL DEFAULT '',
  error      text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_chat_user_idx ON ai_chat(user_id, updated_at DESC);

CREATE TABLE ai_chat_message (
  id           uuid PRIMARY KEY,
  chat_id      uuid NOT NULL REFERENCES ai_chat(id) ON DELETE CASCADE,
  ordinal      integer NOT NULL,
  role         text NOT NULL CHECK (role IN ('user','assistant','tool','action')),
  content      text NOT NULL DEFAULT '',
  tool_name    text,
  tool_args    text,
  action_state text CHECK (action_state IN ('pending','approved','rejected','failed')),
  decided_by   text,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chat_id, ordinal),
  CHECK ((role = 'action') = (action_state IS NOT NULL)),
  CHECK (role NOT IN ('tool','action') OR tool_name IS NOT NULL)
);
