import { createFileRoute, redirect } from "@tanstack/react-router";

// Requests became part of Waiting. An old link or bookmark still lands there.
export const Route = createFileRoute("/app/requests")({
  beforeLoad: () => {
    throw redirect({ to: "/app/waiting", replace: true });
  },
});
