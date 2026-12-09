import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { CustomerRef } from "@/lib/owner/customer";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { SentView } from "@/components/owner/SentView";
import { ownerListSentActivity } from "@/lib/owner/activity.functions";
import { ownerHeadMeta } from "@/lib/owner/head";

export const Route = createFileRoute("/app/sent")({
  head: () => ({
    meta: [{ title: "Sent to customers — Top Elite Auto Shop" }, ...ownerHeadMeta],
  }),
  component: SentPage,
});

function SentPage() {
  const navigate = useNavigate();
  const load = useServerFn(ownerListSentActivity);
  const query = useQuery({ queryKey: ["owner", "sent-activity"], queryFn: () => load() });
  return (
    <SentView
      items={query.data ?? []}
      now={Date.now()}
      status={query.status}
      onOpenCustomer={(customer: CustomerRef) =>
        navigate({
          to: "/app/customers/$customerId",
          params: { customerId: customer.key },
          search: { name: customer.name },
          resetScroll: false,
        })
      }
    />
  );
}
