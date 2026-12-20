import { createFileRoute, redirect } from "@tanstack/react-router";
import { isBucket, type Bucket } from "@/lib/owner/money";

// Quotes split in two by whose move it is: a job to price is on Waiting, a
// quote already sent is on Money. An old link goes to whichever it meant.
export const Route = createFileRoute("/app/quotes")({
  validateSearch: (
    s: Record<string, unknown>,
  ): { inquiry?: string; bucket?: Bucket; show?: string } => ({
    ...(typeof s["inquiry"] === "string" ? { inquiry: s["inquiry"] } : {}),
    ...(isBucket(s["bucket"]) ? { bucket: s["bucket"] } : {}),
    ...(typeof s["show"] === "string" ? { show: s["show"] } : {}),
  }),
  beforeLoad: ({ search }) => {
    if (search.inquiry)
      throw redirect({ to: "/app/waiting", search: { inquiry: search.inquiry }, replace: true });
    const show = search.bucket
      ? search.bucket
      : search.show === "to-chase"
        ? "quiet"
        : search.show === "needs-you"
          ? "accepted"
          : undefined;
    if (show || search.show === "sent")
      throw redirect({ to: "/app/money", search: show ? { show } : {}, replace: true });
    throw redirect({ to: "/app/waiting", replace: true });
  },
});
