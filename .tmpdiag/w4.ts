import { readOnly } from "./ro"; readOnly();
const { waveRead, WAVE_BUSINESS_ID } = await import("@/server/owner/wave.server");
const d: any = await waveRead(`query($b:ID!){ business(id:$b){ estimates(page:1,pageSize:6,sort:CREATED_AT_DESC){ edges{ node{ estimateNumber status memo items{ unitPrice quantity subtotal{value} total{value} taxes{ amount{value} } } subtotal{value} discountTotal{value} taxTotal{value} total{value} } } } } }`, { b: WAVE_BUSINESS_ID });
for (const e of d.business.estimates.edges) console.log(JSON.stringify(e.node));
