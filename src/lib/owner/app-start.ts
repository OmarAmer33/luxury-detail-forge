// The day the shop started using this app: the first time a real owner login
// tapped through the first-run screen. The support login never sets it.
// Money counts nothing from before it, and quotes accepted before it are history.
// The line is the start of that day, shop time (go-live.ts), never the instant.
import { supabase } from "@/integrations/supabase/client";
import { goLiveLine } from "./go-live";

export const appStartQuery = {
  queryKey: ["owner", "app-start"] as const,
  queryFn: async (): Promise<string | null> => {
    const { data, error } = await supabase.rpc("owner_app_started_at");
    if (error) throw error;
    return goLiveLine(data);
  },
  staleTime: 5 * 60_000,
};
