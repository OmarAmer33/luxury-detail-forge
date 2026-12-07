import { ChevronRight } from "lucide-react";
import type { CustomerRef } from "@/lib/owner/customer";

export function CustomerName({
  customer,
  onOpen,
  disabled = false,
  className = "",
}: {
  customer: CustomerRef;
  onOpen?: (customer: CustomerRef) => void;
  disabled?: boolean;
  className?: string;
}) {
  if (!onOpen) return <span className={`min-w-0 break-words ${className}`}>{customer.name}</span>;
  return (
    <button
      type="button"
      data-customer={customer.key}
      aria-label={`Open ${customer.name}'s customer details`}
      disabled={disabled}
      onClick={() => onOpen(customer)}
      className={`group flex min-h-11 min-w-0 items-center gap-1 text-left font-bold break-words underline decoration-border-dark underline-offset-4 disabled:opacity-50 ${className}`}
    >
      <span className="min-w-0">{customer.name}</span>
      <ChevronRight className="h-4 w-4 shrink-0 text-section-dark-fg/60" aria-hidden />
    </button>
  );
}
