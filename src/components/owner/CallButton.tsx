import { Phone, PhoneOff } from "lucide-react";

export function CallButton({ name, phone }: { name: string; phone: string | null }) {
  if (!phone)
    return (
      <span className="inline-flex min-h-12 shrink-0 items-center gap-1 text-xs text-section-dark-fg/50">
        <PhoneOff className="h-4 w-4" aria-hidden /> No number
      </span>
    );
  const href = `tel:${phone.replace(/[^\d+]/g, "")}`;
  return (
    <a
      href={href}
      aria-label={`Call ${name}`}
      className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-xl border-2 border-border-dark text-section-dark-fg"
    >
      <Phone className="h-5 w-5" aria-hidden />
    </a>
  );
}
