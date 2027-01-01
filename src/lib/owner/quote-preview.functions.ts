// The quote he has been asked about, read back from the question's own record
// so he can look at it properly before he answers. Read-only: it reads one
// question of his own and writes nothing, here or in Wave. The yes and the no
// stay in the conversation.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertOwner } from "@/server/owner/guard.server";
import { previewOf, type QuotePreview } from "./quote-preview";
import { quoteValidDays } from "./quotes";

export const ownerQuotePreview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ questionId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }): Promise<QuotePreview> => {
    await assertOwner(context.supabase);
    // His own sign-in reads it: only a question he was asked can come back.
    const { data: rows, error } = await context.supabase
      .from("assistant_confirmations")
      .select("id, kind, actions, answers, created_at")
      .eq("owner_id", context.userId)
      .or(`id.eq.${data.questionId},answers.eq.${data.questionId}`)
      .limit(5);
    if (error) throw new Error("The quote could not be read.");
    const asked = (rows ?? []).find((r) => r.id === data.questionId && r.kind === "asked");
    const kind = (rows ?? []).find((r) => r.answers === data.questionId)?.kind;
    return previewOf(
      asked
        ? {
            askedAt: asked.created_at,
            actions: Array.isArray(asked.actions)
              ? (asked.actions as unknown as { tool: string; plan: unknown; twin?: unknown }[])
              : [],
            answer: kind === "yes" || kind === "no" || kind === "dropped" ? kind : null,
          }
        : null,
      Date.now(),
      quoteValidDays(process.env["QUOTE_VALID_DAYS"]),
    );
  });
