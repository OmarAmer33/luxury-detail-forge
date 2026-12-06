// Single-use send tokens, bound to the signed-in owner and to the hash of the
// exact quote (lines, quantities, prices, tax, total, customer email).
export type TokenStore = {
  insert(row: { ownerId: string; quoteHash: string; expiresAt: Date }): Promise<string>;
  /** Marks the token used only if it matches, is unused and unexpired. Atomic. */
  consume(row: { id: string; ownerId: string; quoteHash: string; now: Date }): Promise<boolean>;
};

export const SEND_TOKEN_TTL_MS = 10 * 60_000;

export function mintSendToken(
  store: TokenStore,
  ownerId: string,
  quoteHash: string,
  now = new Date(),
) {
  return store.insert({
    ownerId,
    quoteHash,
    expiresAt: new Date(now.getTime() + SEND_TOKEN_TTL_MS),
  });
}

export function consumeSendToken(
  store: TokenStore,
  t: { id: string; ownerId: string; quoteHash: string },
  now = new Date(),
) {
  return store.consume({ ...t, now });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- supabaseAdmin, kept loose so tests need no client
type Admin = { from: (t: string) => any };

export function dbTokenStore(admin: Admin): TokenStore {
  return {
    async insert({ ownerId, quoteHash, expiresAt }) {
      const { data, error } = await admin
        .from("quote_send_tokens")
        .insert({ owner_id: ownerId, quote_hash: quoteHash, expires_at: expiresAt.toISOString() })
        .select("id")
        .single();
      if (error || !data) throw new Error("Could not prepare the quote");
      return data.id as string;
    },
    async consume({ id, ownerId, quoteHash, now }) {
      const { data, error } = await admin
        .from("quote_send_tokens")
        .update({ used_at: now.toISOString() })
        .eq("id", id)
        .eq("owner_id", ownerId)
        .eq("quote_hash", quoteHash)
        .is("used_at", null)
        .gt("expires_at", now.toISOString())
        .select("id");
      return !error && Array.isArray(data) && data.length === 1;
    },
  };
}
