import { createServerFn } from "@tanstack/react-start";
import { getRequest, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { sendOwnerLink } from "@/server/owner/login.server";

export const ownerRequestLink = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({ email: z.string().trim().toLowerCase().email().max(254) }).parse(d),
  )
  .handler(async ({ data }) => {
    const req = getRequest();
    const hdr = getRequestHeader("origin");
    const origin = hdr && /^https?:\/\/[^/]+$/.test(hdr) ? hdr : new URL(req.url).origin;
    const redirect = `${origin}/app/auth/callback?email=${encodeURIComponent(data.email)}`;
    try {
      await sendOwnerLink(data.email, redirect);
    } catch (e) {
      console.error("[owner][login] unexpected:", e);
    }
    return { ok: true as const };
  });
