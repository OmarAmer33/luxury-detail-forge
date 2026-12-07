import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { WelcomeView } from "@/components/owner/WelcomeView";
import { WELCOME_SEEN_KEY, safeWelcomeNext } from "@/lib/owner/welcome";
import { ownerMarkWelcomeSeen } from "@/lib/owner/welcome.functions";

export const Route = createFileRoute("/app/welcome")({
  validateSearch: (s: Record<string, unknown>): { next?: string } =>
    typeof s["next"] === "string" ? { next: s["next"] } : {},
  component: WelcomePage,
});

function WelcomePage() {
  const navigate = useNavigate();
  const markSeen = useServerFn(ownerMarkWelcomeSeen);
  const { next } = Route.useSearch();
  const [failed, setFailed] = useState(false);
  return (
    <WelcomeView
      onDone={() => {
        setFailed(false);
        void markSeen()
          .then(() => {
            // Offline fallback; the owner-scoped record was written first.
            localStorage.setItem(WELCOME_SEEN_KEY, "1");
            const destination = safeWelcomeNext(next);
            if (destination === "/app") navigate({ to: "/app", replace: true });
            else window.location.replace(destination);
          })
          .catch(() => setFailed(true));
      }}
      extra={
        <>
          {failed && (
            <p role="alert" className="mt-3 text-base text-red-soft">
              Couldn't save that you've seen this. Try Show me again.
            </p>
          )}
          <Link
            to="/app/install"
            className="mt-4 flex min-h-12 items-center justify-center text-base text-section-dark-fg/70 underline underline-offset-4"
          >
            How to put this on your home screen
          </Link>
        </>
      }
    />
  );
}
