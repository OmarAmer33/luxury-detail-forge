# src/server/assistant

- The brain (brain.server.ts) never imports a framework, a client or anything about a channel. A new channel is a new adapter that builds an AssistantIncoming and delivers the AssistantReply; nothing here changes for it.
- registry.server.ts is the only way the assistant touches anything. A tool has a name, a zod schema, a one-line description and a permission: read, confirm or never. Only classes in RUNNABLE run; today that is read alone. A new class of tool is a decision, not an edit.
- runTool writes one assistant_tool_calls row for every call, whatever happened (ok, error, refused, unknown tool). If the row can't be written the result is withheld and the turn stops (AuditError). Never return a tool result another way.
- Tools take their data from the AssistantReads port (reads.server.ts) and import no reader themselves. Every function on the port is an existing read; the appointments client is passed through lookOnly, and the price list through readWaveCatalogUnnoted so not even a health note is written.
- store.server.ts is the only file that writes, insert-only, into assistant_conversations, assistant_messages, assistant_tool_calls and assistant_requests. The app's login has no update or delete on them.
- Prices come from buildDraftLines over the live Wave price list. The catalogue snapshot is never a stand-in: if the list can't be read the lookup fails. A line with no price carries no number, and a total is given only when every line is priced.
- Two rules are in the instructions (src/lib/assistant/instructions.ts) and in code: a dollar amount no lookup returned for this message is replaced by NO_FIGURE (ungroundedAmounts), and a turn-down with nothing noted is noted by the code (soundsLikeRefusal). pass_on is a built-in, not a registry tool: it writes only assistant_requests.
- The instructions hold nothing about the agency that builds and runs the app, so there is nothing to leak. Never add any.
- model.server.ts is the only file that names a model or imports @lovable.dev/ai-gateway. Generated model types live in generated/ai-gateway (outside src); regenerate with `bunx ai-gateway generate --model <slug> --output generated/ai-gateway`.
- tests/assistant-fence.test.ts scans this folder. If it fails, fix the code, never the test. Its import list is by name: adding to it is a decision that the name is a read.
