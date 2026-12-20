import { createFileRoute, redirect } from "@tanstack/react-router";

// The Inbox became part of Waiting. An old link still opens the same conversation there.
export const Route = createFileRoute("/app/inbox")({
  validateSearch: (s: Record<string, unknown>): { conversation?: string } =>
    typeof s["conversation"] === "string" ? { conversation: s["conversation"] } : {},
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/app/waiting", search, replace: true });
  },
});
