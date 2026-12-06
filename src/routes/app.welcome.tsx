import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { WelcomeView } from "@/components/owner/WelcomeView";
import { WELCOME_SEEN_KEY } from "@/lib/owner/welcome";

export const Route = createFileRoute("/app/welcome")({
  component: WelcomePage,
});

function WelcomePage() {
  const navigate = useNavigate();
  return (
    <WelcomeView
      onDone={() => {
        localStorage.setItem(WELCOME_SEEN_KEY, "1");
        navigate({ to: "/app" });
      }}
      extra={
        <Link
          to="/app/install"
          className="mt-4 flex min-h-12 items-center justify-center text-base text-section-dark-fg/70 underline underline-offset-4"
        >
          How to put this on your home screen
        </Link>
      }
    />
  );
}
