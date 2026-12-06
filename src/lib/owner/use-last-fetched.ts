import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

/** Newest successful fetch time across the shop app's data, kept in memory only. */
export function useLastFetched(): number | null {
  const qc = useQueryClient();
  const read = () => {
    let max = 0;
    for (const q of qc.getQueryCache().findAll({ queryKey: ["owner"] }))
      max = Math.max(max, q.state.dataUpdatedAt);
    return max || null;
  };
  const [v, setV] = useState<number | null>(null);
  useEffect(() => {
    setV(read());
    return qc.getQueryCache().subscribe(() => setV(read()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qc]);
  return v;
}
