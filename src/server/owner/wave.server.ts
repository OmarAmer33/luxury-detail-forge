// Read-only window onto the owner's Wave books. This file can only ask
// questions: every document must be a GraphQL `query`, checked before any
// network call, and there is no write, send, create, edit or delete in it.
// Sending a quote is a separate, locked module that this file never touches.
import {
  booksFromWave,
  catalogFromWave,
  type WaveBooks,
  type WaveEstimate,
  type WaveInvoice,
  type WaveProduct,
} from "@/lib/owner/wave-map";
import type { CatalogProduct } from "@/lib/owner/quotes";

const GATEWAY = "https://connector-gateway.lovable.dev/waveapps/graphql/public";
/** Business:5bf99373-ec14-47e3-aad1-cca868ccb05d — pinned so a different login can never be shown as his. */
export const WAVE_BUSINESS_ID = "QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVk";
export const WAVE_BUSINESS_NAME = "Top Elite Auto LLC";
export const WAVE_TIMEOUT_MS = 15_000;
const PAGE = 100;
const MAX_PAGES = 20;

export type WaveFailure = "not_linked" | "no_access" | "wrong_business" | "unreachable";
export const WAVE_REASONS: Record<WaveFailure, string> = {
  not_linked: "Wave isn't linked yet",
  no_access: "Wave says this app doesn't have access to your books",
  wrong_business: "The Wave account linked here isn't Top Elite Auto's, so nothing is shown",
  unreachable: "Couldn't read Wave just now",
};
export class WaveError extends Error {
  constructor(public kind: WaveFailure) {
    super(kind);
  }
}

/** Refuses anything that is not a plain read, before the network is touched. */
export function assertReadOnly(document: string): void {
  if (!/^\s*query\b/.test(document) || /\b(mutation|subscription)\b/i.test(document))
    throw new Error("Wave is read-only here");
}

export type WaveDeps = {
  fetch: typeof fetch;
  lovableKey: string | undefined;
  connectionKey: string | undefined;
};
const depsFromEnv = (): WaveDeps => ({
  fetch: globalThis.fetch,
  lovableKey: process.env["LOVABLE_API_KEY"],
  connectionKey: process.env["WAVEAPPS_API_KEY"],
});

export async function waveRead<T>(
  document: string,
  variables: Record<string, unknown>,
  deps: WaveDeps = depsFromEnv(),
): Promise<T> {
  assertReadOnly(document);
  if (!deps.lovableKey || !deps.connectionKey) throw new WaveError("not_linked");
  let res: Response;
  try {
    res = await deps.fetch(GATEWAY, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${deps.lovableKey}`,
        "X-Connection-Api-Key": deps.connectionKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: document, variables }),
      signal: AbortSignal.timeout(WAVE_TIMEOUT_MS),
    });
  } catch {
    throw new WaveError("unreachable");
  }
  if (res.status === 401 || res.status === 403) throw new WaveError("no_access");
  if (!res.ok) {
    console.error(`Wave read failed [${res.status}]: ${(await res.text()).slice(0, 500)}`);
    throw new WaveError("unreachable");
  }
  const body = (await res.json().catch(() => null)) as {
    data?: T;
    errors?: { message?: string; extensions?: { code?: string } }[];
  } | null;
  if (!body || body.errors?.length || !body.data) {
    const codes = (body?.errors ?? []).map((e) => e.extensions?.code ?? "");
    console.error(`Wave read failed: ${JSON.stringify(body?.errors ?? "no body").slice(0, 500)}`);
    throw new WaveError(
      codes.some((c) => /UNAUTH|FORBIDDEN/i.test(c)) ? "no_access" : "unreachable",
    );
  }
  return body.data;
}

const PAYMENT = "id amount paymentDate createdAt active state transactionType";
const ESTIMATES = `estimates(page:$page,pageSize:${PAGE},sort:CREATED_AT_DESC){ pageInfo{totalPages} edges{node{ id estimateNumber status estimateDate dueDate createdAt lastSentAt lastViewedAt total{value} customer{name email phone mobile} items{product{name}} history{state timestamp} payments{${PAYMENT}} }}}`;
const INVOICES = `invoices(page:$page,pageSize:${PAGE}){ pageInfo{totalPages} edges{node{ id payments{${PAYMENT} origin} }}}`;
const PRODUCTS = `products(page:$page,pageSize:${PAGE}){ pageInfo{totalPages} edges{node{ id name unitPrice isSold isArchived defaultSalesTaxes{id} }}}`;
const doc = (field: string) => `query($id:ID!,$page:Int!){ business(id:$id){ name ${field} }}`;

type Paged<T> = { pageInfo: { totalPages: number }; edges: { node: T }[] };
type Business = { name: string } & Record<string, Paged<unknown>>;

/** Every page of one list. The business name is checked on the first page. */
async function readAll<T>(key: string, field: string, deps?: WaveDeps): Promise<T[]> {
  const page = async (n: number) => {
    const data = await waveRead<{ business: Business | null }>(
      doc(field),
      { id: WAVE_BUSINESS_ID, page: n },
      deps,
    );
    if (!data.business || data.business.name !== WAVE_BUSINESS_NAME)
      throw new WaveError("wrong_business");
    return data.business[key] as Paged<T>;
  };
  const first = await page(1);
  // More pages than this would be a different business; refuse rather than show part of it.
  if (first.pageInfo.totalPages > MAX_PAGES) throw new WaveError("unreachable");
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, first.pageInfo.totalPages - 1) }, (_, i) => page(i + 2)),
  );
  return [first, ...rest].flatMap((p) => p.edges.map((e) => e.node));
}

/** His estimates and the payments recorded in Wave. Reads only. */
export async function loadWaveBooks(deps?: WaveDeps): Promise<WaveBooks> {
  const [estimates, invoices] = await Promise.all([
    readAll<WaveEstimate>("estimates", ESTIMATES, deps),
    readAll<WaveInvoice>("invoices", INVOICES, deps),
  ]);
  return booksFromWave(estimates, invoices);
}

/** His price list as it is in Wave right now. Reads only. */
export async function loadWaveCatalog(deps?: WaveDeps): Promise<Record<string, CatalogProduct>> {
  return catalogFromWave(await readAll<WaveProduct>("products", PRODUCTS, deps));
}

export const waveReason = (error: unknown): string =>
  WAVE_REASONS[error instanceof WaveError ? error.kind : "unreachable"];
