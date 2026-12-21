import { ownerHeadMeta } from "@/lib/owner/head";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { BigButton, OwnerFrame } from "@/components/owner/OwnerShell";

// Nothing emails a way in but the code now. This address stays only so an
// older email's button lands on something that says so, not a missing page.
export const Route = createFileRoute("/app_/auth/callback")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Sign in — Top Elite Auto Shop" }, ...ownerHeadMeta],
  }),
  component: OldLink,
});

function OldLink() {
  const navigate = useNavigate();
  return (
    <OwnerFrame>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-5 py-10">
        <h1 className="text-3xl font-bold">Sign in with a code</h1>
        <p className="text-lg text-app-muted">
          The shop app no longer signs you in from an email. Open the app, ask for a code, and type
          it in there.
        </p>
        <BigButton onClick={() => navigate({ to: "/app/login", replace: true })}>
          Go to sign in
        </BigButton>
      </div>
    </OwnerFrame>
  );
}
