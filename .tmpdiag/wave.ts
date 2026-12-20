import { readOnly } from "./ro"; readOnly();
const { waveRead, WAVE_BUSINESS_ID } = await import("@/server/owner/wave.server");
const ty = async (n: string) => {
  const d: any = await waveRead(`query($n:String!){ __type(name:$n){ fields{ name type{ name kind ofType{ name kind ofType{name} } } } inputFields{ name type{ name kind ofType{ name kind } } } enumValues{ name } } }`, { n });
  const t = d.__type; if (!t) return console.log(n, "none");
  console.log("==", n, (t.fields ?? t.inputFields ?? t.enumValues ?? []).map((f: any) => f.name + (f.type ? ":" + (f.type.name ?? f.type.ofType?.name ?? f.type.ofType?.ofType?.name) : "")).join(", "));
};
for (const n of ["Estimate","EstimateItem","EstimateCreateInput","EstimateSendInput","EstimateStatus","EstimateDiscount","EstimateItemTax","Mutation"]) await ty(n);
let page = 1; const counts: Record<string, number> = {}; const appr: any[] = [];
for (;;) {
  const d: any = await waveRead(`query($id:ID!,$p:Int!){ business(id:$id){ estimates(page:$p,pageSize:100){ pageInfo{totalPages} edges{ node{ estimateNumber status lastSentAt createdAt customer{name} } } } } }`, { id: WAVE_BUSINESS_ID, p: page });
  for (const e of d.business.estimates.edges) { const n = e.node; const k = n.status + (n.lastSentAt ? "+sent" : ""); counts[k] = (counts[k] ?? 0) + 1; if (n.status === "APPROVED") appr.push([n.estimateNumber, n.createdAt.slice(0,10), !!n.lastSentAt, (n.customer?.name ?? "").slice(0,3)]); }
  if (page >= d.business.estimates.pageInfo.totalPages) break; page++;
}
console.log(counts); console.log("APPROVED:", JSON.stringify(appr));
