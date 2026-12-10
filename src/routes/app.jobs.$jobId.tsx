import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { JobView, type JobActions } from "@/components/owner/JobView";
import { supabase } from "@/integrations/supabase/client";
import type { CustomerRef } from "@/lib/owner/customer";
import { ownerPageHead } from "@/lib/owner/head";
import {
  ownerAddJobPhoto,
  ownerJob,
  ownerRetryPayment,
  ownerReversePayment,
  ownerSetJobStatus,
  ownerTakePayment,
} from "@/lib/owner/jobs.functions";
import { useOnline } from "@/lib/owner/use-online";

export const Route = createFileRoute("/app/jobs/$jobId")({
  head: () =>
    ownerPageHead(
      "Job — Top Elite Auto Shop",
      "One car on one visit: where it is, what has been paid and what is still owed.",
    ),
  component: JobPage,
});

const PHOTO_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};

function JobPage() {
  const { jobId } = Route.useParams();
  const navigate = useNavigate();
  const router = useRouter();
  const qc = useQueryClient();
  const online = useOnline();
  const load = useServerFn(ownerJob);
  const take = useServerFn(ownerTakePayment);
  const retry = useServerFn(ownerRetryPayment);
  const reverse = useServerFn(ownerReversePayment);
  const setStatus = useServerFn(ownerSetJobStatus);
  const addPhoto = useServerFn(ownerAddJobPhoto);
  const q = useQuery({
    queryKey: ["owner", "job", jobId],
    queryFn: () => load({ data: { id: jobId } }),
    enabled: online,
  });
  const paths = q.data?.photos.map((p) => p.path) ?? [];
  // Photo links are short-lived and made on this phone; nothing is kept on the device.
  const urls = useQuery({
    queryKey: ["owner", "job-photos", jobId, paths.join("|")],
    enabled: online && paths.length > 0,
    queryFn: async () => {
      const { data } = await supabase.storage.from("job-photos").createSignedUrls(paths, 600);
      return Object.fromEntries((data ?? []).map((d) => [d.path ?? "", d.signedUrl]));
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["owner"] });
  const back = () => (router.history.length > 1 ? router.history.back() : navigate({ to: "/app" }));

  if (q.status === "pending")
    return (
      <p className="mt-10 text-center text-lg">
        {online ? "Loading…" : "You're offline. This job can't be loaded."}
      </p>
    );
  if (q.status === "error")
    return (
      <p className="mt-10 text-center text-lg">Couldn't load this job. Pull down to try again.</p>
    );
  if (!q.data)
    return (
      <div className="mx-auto max-w-xl">
        <h1 className="text-3xl font-bold">Job not found</h1>
        <p className="mt-3 text-lg text-section-dark-fg/70">It isn't in this app's records.</p>
      </div>
    );
  const d = q.data;
  const actions: JobActions = {
    takePayment: async (input) => {
      try {
        return (await take({ data: { jobId, ...input } })).event;
      } finally {
        await refresh();
      }
    },
    retry: async (eventId) => {
      try {
        return (await retry({ data: { eventId } })).event;
      } finally {
        await refresh();
      }
    },
    undo: async (eventId) => {
      try {
        return await reverse({ data: { eventId, reversalId: crypto.randomUUID() } });
      } finally {
        await refresh();
      }
    },
    setStatus: async (status) => {
      try {
        const out = await setStatus({ data: { jobId, status } });
        return { ok: out.ok, text: out.text };
      } finally {
        await refresh();
      }
    },
    addPhoto: async (kind, file) => {
      const ext = PHOTO_TYPES[file.type];
      if (!ext) throw new Error("Not a photo");
      const path = `${jobId}/${kind}-${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage
        .from("job-photos")
        .upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      await addPhoto({ data: { jobId, kind, path } });
      await refresh();
    },
  };
  return (
    <JobView
      job={d.job}
      events={d.events}
      totalCents={d.total.cents}
      totalNote={d.total.note}
      settings={d.settings}
      texts={d.texts}
      writesOn={d.writesOn}
      photos={d.photos.map((p) => ({ id: p.id, kind: p.kind, url: urls.data?.[p.path] ?? null }))}
      unreadNotices={d.unreadNotices}
      offline={!online}
      actions={actions}
      onBack={back}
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
