import { readOnly } from "./ro"; readOnly();
const { waveRead } = await import("@/server/owner/wave.server");
for (const n of ["Estimate","EstimateDiscount","FixedEstimateDiscount","EstimateCreateOutput"]) {
const d: any = await waveRead(`query($n:String!){ __type(name:$n){ kind fields{ name } possibleTypes{ name } } }`, { n });
console.log(n, d.__type?.kind, (d.__type?.fields ?? []).map((f: any) => f.name).join(" "), (d.__type?.possibleTypes ?? []).map((f: any) => f.name).join(" "));}
