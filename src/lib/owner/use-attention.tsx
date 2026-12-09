// Which items the owner has tapped into, for the cards. The real app reads and
// writes them under his sign-in; the demo keeps them in memory only.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { attentionOf, type Attention } from "./attention";

type Ctx = {
  /** null until opens have loaded: a card then shows no marker rather than a guess. */
  stateOf: (key: string) => Attention | null;
  /** Called when he taps a button or link on an item. Recorded once, never changed. */
  mark: (key: string) => void;
};

const AttentionContext = createContext<Ctx>({ stateOf: () => null, mark: () => undefined });

export const useAttention = () => useContext(AttentionContext);

/** Demo and tests: a fixed starting set, changes kept in memory. */
export function StaticAttentionProvider({
  opened,
  children,
}: {
  opened: readonly string[];
  children: ReactNode;
}) {
  const [set, setSet] = useState(() => new Set(opened));
  const value = useMemo<Ctx>(
    () => ({
      stateOf: (key) => attentionOf(key, set),
      mark: (key) => setSet((s) => (s.has(key) ? s : new Set(s).add(key))),
    }),
    [set],
  );
  return <AttentionContext.Provider value={value}>{children}</AttentionContext.Provider>;
}

const APP_OPEN_EVERY_MS = 60_000;

export function AttentionProvider({ children }: { children: ReactNode }) {
  const [local, setLocal] = useState<ReadonlySet<string>>(() => new Set());
  const opens = useQuery({
    queryKey: ["owner", "item-opens"],
    queryFn: async () => {
      // Only the owner's own taps count; a support login's never do.
      const { data, error } = await supabase
        .from("owner_item_opens")
        .select("item_key")
        .eq("support", false)
        .gte("first_opened_at", new Date(Date.now() - 45 * 86_400_000).toISOString())
        .limit(5000);
      if (error) throw error;
      return data.map((r) => r.item_key);
    },
  });

  // "The app was open": signed in and on screen. Says nothing about what he looked at.
  useEffect(() => {
    let last = 0;
    const record = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      if (Date.now() - last < APP_OPEN_EVERY_MS) return;
      last = Date.now();
      void supabase
        .from("owner_app_opens")
        .upsert({ last_opened_at: new Date().toISOString() })
        .then(({ error }) => {
          if (error) console.error("[owner] app open not recorded:", error.message);
        });
    };
    record();
    document.addEventListener("visibilitychange", record);
    return () => document.removeEventListener("visibilitychange", record);
  }, []);

  const mark = useCallback((key: string) => {
    setLocal((s) => {
      if (s.has(key)) return s;
      void supabase
        .from("owner_item_opens")
        .upsert({ item_key: key }, { onConflict: "owner_id,item_key", ignoreDuplicates: true })
        .then(({ error }) => {
          if (error) console.error("[owner] item open not recorded:", error.message);
        });
      return new Set(s).add(key);
    });
  }, []);

  const value = useMemo<Ctx>(() => {
    const all = new Set([...(opens.data ?? []), ...local]);
    return {
      stateOf: (key) => (opens.data || local.has(key) ? attentionOf(key, all) : null),
      mark,
    };
  }, [opens.data, local, mark]);
  return <AttentionContext.Provider value={value}>{children}</AttentionContext.Provider>;
}
