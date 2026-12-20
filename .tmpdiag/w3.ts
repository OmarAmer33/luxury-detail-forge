import { readOnly } from "./ro"; readOnly();
import { readFileSync } from "fs";
const { waveRead, WAVE_BUSINESS_ID } = await import("@/server/owner/wave.server");
const st = JSON.parse(readFileSync("/tmp/dtest/state.json","utf8"));
for (const f of ["viewUrl","pdfUrl","memo footer title","items{ subtotal{value} total{value} taxes{ amount{value} salesTax{ id } } } subtotal{value} discountTotal{value} taxTotal{value} total{value}", "history{state timestamp}"]) {
  try { const d: any = await waveRead(`query($b:ID!,$e:ID!){ business(id:$b){ estimate(id:$e){ ${f} } } }`, { b: WAVE_BUSINESS_ID, e: st.estimateId }); console.log(f, "=>", JSON.stringify(d.business.estimate).replace(/(https:\/\/[^"]{60})[^"]*/g,"$1…")); } catch (e: any) { console.log(f, "FAILED", String(e?.detail?.message ?? e).slice(0,200)); }
}
