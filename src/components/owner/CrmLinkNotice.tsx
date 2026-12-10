import { AlertTriangle } from "lucide-react";
import { CRM_NOT_CONNECTED, CRM_NOT_CONNECTED_TITLE } from "@/lib/owner/crm-link";

/** Shown on every screen only while the app has no CRM connection at all. */
export function CrmLinkNotice({ connected }: { connected: boolean | undefined }) {
  if (connected !== false) return null;
  return (
    <section
      role="alert"
      data-crm-not-connected
      className="mb-4 rounded-2xl border-2 border-star-gold p-4"
    >
      <h2 className="flex items-center gap-2 text-xl font-bold">
        <AlertTriangle className="h-6 w-6 shrink-0 text-star-gold" aria-hidden />
        {CRM_NOT_CONNECTED_TITLE}
      </h2>
      <p className="mt-2 text-base text-section-dark-fg/80">{CRM_NOT_CONNECTED}</p>
    </section>
  );
}
