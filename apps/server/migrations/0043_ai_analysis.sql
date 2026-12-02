-- 1.14 KI-Auswertung (Ollama + freigegebenes Qwen-Modell): eigene Auswertungen je Benutzer, Quellen und Interpretation
-- getrennt gespeichert (keine JSON-Spalten). Je Benutzer/Datensatz bleiben die letzten fünf Auswertungen erhalten.
CREATE TABLE ai_analysis (
  id             uuid PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  task           text NOT NULL CHECK (task IN ('contact','ticket','server')),
  target_id      uuid NOT NULL,
  state          text NOT NULL DEFAULT 'running' CHECK (state IN ('running','succeeded','failed')),
  model          text NOT NULL,
  model_digest   text NOT NULL CHECK (model_digest ~ '^[a-f0-9]{64}$'),
  summary        text,
  category       text CHECK (category IN ('availability','performance','storage','network','security','update','relationship','billing','request','other')),
  priority       text CHECK (priority IN ('low','normal','high','urgent')),
  possible_cause text,
  recommendation text,
  skipped        integer NOT NULL DEFAULT 0,
  elapsed_ms     integer,
  error          text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  CHECK (state <> 'succeeded' OR (summary IS NOT NULL AND category IS NOT NULL AND priority IS NOT NULL AND possible_cause IS NOT NULL AND recommendation IS NOT NULL))
);
CREATE INDEX ai_analysis_target_idx ON ai_analysis(user_id, task, target_id, created_at DESC);
CREATE INDEX ai_analysis_running_idx ON ai_analysis(user_id) WHERE state = 'running';

CREATE TABLE ai_analysis_fact (
  analysis_id uuid NOT NULL REFERENCES ai_analysis(id) ON DELETE CASCADE,
  ordinal     integer NOT NULL,
  ref         text NOT NULL CHECK (ref ~ '^s[1-6]$'),
  kind        text NOT NULL,
  title       text NOT NULL,
  detail      text NOT NULL,
  occurred_at timestamptz,
  cited       boolean NOT NULL DEFAULT false,
  PRIMARY KEY (analysis_id, ordinal)
);

CREATE TABLE ai_analysis_similar (
  analysis_id uuid NOT NULL REFERENCES ai_analysis(id) ON DELETE CASCADE,
  ordinal     integer NOT NULL,
  ticket_id   uuid NOT NULL,
  title       text NOT NULL,
  similarity  numeric(4,3) NOT NULL,
  PRIMARY KEY (analysis_id, ordinal)
);
