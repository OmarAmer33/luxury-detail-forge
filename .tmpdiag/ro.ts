// read-only guard: no Wave mutation, no non-GET to the messages system
export function readOnly() {
  const real = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const host = new URL(url).hostname;
    if (host === new URL(process.env.SUPABASE_URL!).hostname) {
      if (method !== "GET" && !/\/rest\/v1\/rpc\//.test(url)) throw new Error("RO guard: db write " + url);
      return real(input, init);
    }
    if (url.includes("connector-gateway.lovable.dev/waveapps")) {
      const q = JSON.parse(String(init?.body ?? "{}")).query ?? "";
      if (/^\s*mutation/i.test(q)) throw new Error("RO guard: wave mutation");
      return real(input, init);
    }
    if (host === "services.leadconnectorhq.com" && method === "GET") return real(input, init);
    throw new Error(`RO guard blocked ${method} ${url}`);
  }) as any;
}
