CREATE TABLE public.assistant_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  channel text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_conversations_owner_idx ON public.assistant_conversations (owner_id, started_at DESC);
GRANT SELECT, INSERT ON public.assistant_conversations TO authenticated;
GRANT ALL ON public.assistant_conversations TO service_role;
ALTER TABLE public.assistant_conversations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their own assistant conversations" ON public.assistant_conversations
  FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()));
CREATE POLICY "Owners start their own assistant conversations" ON public.assistant_conversations
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (select auth.uid()) AND (select public.is_owner()));
COMMENT ON TABLE public.assistant_conversations IS 'One row per assistant conversation. channel names how the messages arrived (app_chat today). Insert-only from the app.';

CREATE TABLE public.assistant_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
  owner_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'assistant')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_messages_conversation_idx ON public.assistant_messages (conversation_id, created_at);
CREATE INDEX assistant_messages_owner_idx ON public.assistant_messages (owner_id, created_at DESC);
GRANT SELECT, INSERT ON public.assistant_messages TO authenticated;
GRANT ALL ON public.assistant_messages TO service_role;
ALTER TABLE public.assistant_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their own assistant messages" ON public.assistant_messages
  FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()));
CREATE POLICY "Owners add their own assistant messages" ON public.assistant_messages
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (select auth.uid()) AND (select public.is_owner()));
COMMENT ON TABLE public.assistant_messages IS 'Every assistant message in (role owner) and out (role assistant), word for word. Insert-only from the app.';

CREATE TABLE public.assistant_tool_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
  message_id uuid REFERENCES public.assistant_messages(id),
  owner_id uuid NOT NULL,
  tool text NOT NULL,
  permission text NOT NULL CHECK (permission IN ('read', 'confirm', 'never', 'unknown')),
  arguments jsonb NOT NULL DEFAULT '{}'::jsonb,
  outcome text NOT NULL CHECK (outcome IN ('ok', 'error', 'refused')),
  result jsonb,
  error text,
  duration_ms integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_tool_calls_conversation_idx ON public.assistant_tool_calls (conversation_id, created_at);
CREATE INDEX assistant_tool_calls_message_idx ON public.assistant_tool_calls (message_id);
CREATE INDEX assistant_tool_calls_owner_idx ON public.assistant_tool_calls (owner_id, created_at DESC);
GRANT SELECT, INSERT ON public.assistant_tool_calls TO authenticated;
GRANT ALL ON public.assistant_tool_calls TO service_role;
ALTER TABLE public.assistant_tool_calls ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their own assistant tool calls" ON public.assistant_tool_calls
  FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()));
CREATE POLICY "Owners record their own assistant tool calls" ON public.assistant_tool_calls
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (select auth.uid()) AND (select public.is_owner()));
COMMENT ON TABLE public.assistant_tool_calls IS 'Audit: one row for every tool call the assistant makes. outcome ok = it ran, error = it ran and failed, refused = it was not allowed to run (wrong permission class, bad arguments, or a tool that does not exist: permission unknown). message_id is the owner message that led to it. Insert-only from the app.';

CREATE TABLE public.assistant_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
  message_id uuid REFERENCES public.assistant_messages(id),
  owner_id uuid NOT NULL,
  asked text NOT NULL,
  summary text,
  noted_by text NOT NULL CHECK (noted_by IN ('assistant', 'safety_net')),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_note text
);
CREATE INDEX assistant_requests_state_idx ON public.assistant_requests (state, created_at DESC);
CREATE INDEX assistant_requests_conversation_idx ON public.assistant_requests (conversation_id);
CREATE INDEX assistant_requests_message_idx ON public.assistant_requests (message_id);
CREATE INDEX assistant_requests_owner_idx ON public.assistant_requests (owner_id, created_at DESC);
GRANT SELECT, INSERT ON public.assistant_requests TO authenticated;
GRANT ALL ON public.assistant_requests TO service_role;
ALTER TABLE public.assistant_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their own assistant requests" ON public.assistant_requests
  FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()));
CREATE POLICY "Owners add their own assistant requests" ON public.assistant_requests
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (select auth.uid()) AND (select public.is_owner()) AND state = 'open');
COMMENT ON TABLE public.assistant_requests IS 'Things the assistant could not do. asked is the owner''s message word for word; summary is the assistant''s one-line reading of it; noted_by says whether the assistant wrote it down itself or the code did when the assistant failed to. The app can only add open rows; closing one is done from outside the app.';