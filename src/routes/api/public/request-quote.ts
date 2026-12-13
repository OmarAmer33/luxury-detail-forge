// Public endpoint for the website's "request a quote" path: PPF, vinyl wrap
// and paint correction, which cannot be booked into a time slot. It refuses
// any other service, creates no appointment and texts nobody.
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { isQuoteOnly } from "@/lib/services";

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(30),
  email: z.string().trim().email().max(255),
  vehicle: z.string().trim().min(2).max(120),
  condition: z.string().min(1).max(50),
  service: z.string().min(1).max(100).refine(isQuoteOnly),
  hearAbout: z.string().max(50).optional().default(""),
  notes: z.string().max(1000).optional().default(""),
  _hp_url_check: z.string().optional().default(""),
  gclid: z.string().max(200).optional().default(""),
  marketingConsent: z.boolean().optional().default(false),
  transactionalConsent: z.boolean().optional().default(false),
});

export const Route = createFileRoute("/api/public/request-quote")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ success: false, error: "Invalid JSON" }, { status: 400 });
        }
        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          return Response.json({ success: false, error: "Invalid submission" }, { status: 400 });
        }
        const { _hp_url_check, ...d } = parsed.data;
        // Honeypot — silently succeed without saving or sending.
        if (_hp_url_check.length > 0) return Response.json({ success: true });

        const { handleQuoteRequest } = await import("@/server/booking/quote-request.server");
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const result = await handleQuoteRequest(d, {
          // Bound: the live server refuses a fetch called as `deps.fetch(...)`
          // unless its receiver is the global scope (tests/fetch-binding.test.ts).
          fetch: globalThis.fetch.bind(globalThis),
          crmToken: process.env["GHL_PRIVATE_INTEGRATION_TOKEN"],
          emailKey: process.env["RESEND_API_KEY"],
          newId: () => crypto.randomUUID(),
          now: () => new Date(),
          save: async (row) => {
            const { error } = await supabaseAdmin.from("booking_submissions").insert(row as never);
            if (error) console.error("[quote-request] save failed:", error.message);
            return !error;
          },
          record: async (id, outcome) => {
            const { error } = await supabaseAdmin
              .from("booking_submissions")
              .update(outcome)
              .eq("id", id)
              .abortSignal(AbortSignal.timeout(3000));
            return !error;
          },
        });
        if (!result.saved) {
          return Response.json(
            { success: false, error: "Unable to save request" },
            { status: 500 },
          );
        }
        return Response.json({
          success: true,
          emailSent: result.emailSent,
          crmSynced: result.crmSynced,
        });
      },
    },
  },
});
