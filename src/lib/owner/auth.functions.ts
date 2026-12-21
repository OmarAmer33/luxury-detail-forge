import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { sendOwnerCode } from "@/server/owner/login.server";

/** Emails a sign-in code. The reply is the same whoever asked and whatever happened. */
export const ownerRequestCode = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({ email: z.string().trim().toLowerCase().email().max(254) }).parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await sendOwnerCode(data.email);
    } catch (e) {
      console.error("[owner][login] unexpected:", e);
    }
    return { ok: true as const };
  });
