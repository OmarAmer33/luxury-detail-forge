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
import type { WaveFailDetail } from "./wave-health.server";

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
  constructor(
    public kind: WaveFailure,
    /** What actually went wrong, for the health record. Never shown to the owner. */
    public detail?: WaveFailDetail,
  ) {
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
  // Bound on purpose. The live server (Cloudflare Workers) refuses a fetch
  // called as a property of another object ("Illegal invocation"); Node and
  // Bun do not check, so only the live site failed. tests/fetch-binding.test.ts.
  fetch: globalThis.fetch.bind(globalThis),
  lovableKey: process.env["LOVABLE_API_KEY"],
  connectionKey: process.env["WAVEAPPS_API_KEY"],
});

export async function waveRead<T>(
  document: string,
  variables: Record<string, unknown>,
  deps: WaveDeps = depsFromEnv(),
): Promise<T> {
  assertReadOnly(document);
  if (!deps.lovableKey || !deps.connectionKey)
    throw new WaveError("not_linked", {
      stage: "config",
      status: null,
      message: `not set here: ${[!deps.lovableKey && "LOVABLE_API_KEY", !deps.connectionKey && "WAVEAPPS_API_KEY"].filter(Boolean).join(", ")}`,
    });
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
  } catch (err) {
    // The request never got an answer: a timeout, a network fault or a bad header value.
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.error(`Wave read failed [no answer]: ${message}`);
    throw new WaveError("unreachable", { stage: "connect", status: null, message });
  }
  if (!res.ok) {
    const message = (await res.text().catch(() => "")).slice(0, 500);
    console.error(`Wave read failed [${res.status}]: ${message}`);
    throw new WaveError(res.status === 401 || res.status === 403 ? "no_access" : "unreachable", {
      stage: "http",
      status: res.status,
      message,
    });
  }
  const body = (await res.json().catch(() => null)) as {
    data?: T;
    errors?: { message?: string; extensions?: { code?: string } }[];
  } | null;
  if (!body || body.errors?.length || !body.data) {
    const codes = (body?.errors ?? []).map((e) => e.extensions?.code ?? "");
    const message = JSON.stringify(body?.errors ?? "no readable body").slice(0, 500);
    console.error(`Wave read failed: ${message}`);
    throw new WaveError(
      codes.some((c) => /UNAUTH|FORBIDDEN/i.test(String(c))) ? "no_access" : "unreachable",
      { stage: "graphql", status: res.status, message },
    );
  }
  return body.data;
}

const PAYMENT = "id amount paymentDate createdAt active state transactionType";
const ESTIMATES = `estimates(page:$page,pageSize:${PAGE},sort:CREATED_AT_DESC){ pageInfo{totalPages} edges{node{ id estimateNumber status estimateDate dueDate createdAt lastSentAt lastViewedAt viewUrl total{value} customer{name email phone mobile} items{product{name}} history{state timestamp} payments{${PAYMENT}} }}}`;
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
      throw new WaveError("wrong_business", {
        stage: "business",
        status: null,
        message: data.business ? "a different business answered" : "no business returned",
      });
    return data.business[key] as Paged<T>;
  };
  const first = await page(1);
  // More pages than this would be a different business; refuse rather than show part of it.
  if (first.pageInfo.totalPages > MAX_PAGES)
    throw new WaveError("unreachable", {
      stage: "pages",
      status: null,
      message: `${key}: ${first.pageInfo.totalPages} pages`,
    });
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, first.pageInfo.totalPages - 1) }, (_, i) => page(i + 2)),
  );
  return [first, ...rest].flatMap((p) => p.edges.map((e) => e.node));
}

/**
 * Runs a real read and leaves its outcome in the health record, with the
 * actual failure. A read given its own deps (a test) is not noted.
 */
async function noted<T>(
  source: string,
  deps: WaveDeps | undefined,
  run: () => Promise<T>,
  host?: string | null,
): Promise<T> {
  if (deps) return run();
  const { recordWaveRead, notesWaveHealth, requestHost } = await import("./wave-health.server");
  // A preview's read says nothing about the live site, so it is not noted.
  if (!notesWaveHealth(host ?? (await requestHost()))) return run();
  const began = Date.now();
  try {
    const out = await run();
    await recordWaveRead(source, { ok: true, ms: Date.now() - began });
    return out;
  } catch (error) {
    const detail: WaveFailDetail =
      error instanceof WaveError && error.detail
        ? error.detail
        : {
            stage: "other",
            status: null,
            message: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          };
    console.error(`Wave read failed [${source}] at ${detail.stage}: ${detail.message}`);
    await recordWaveRead(source, { ok: false, ms: Date.now() - began, detail });
    throw error;
  }
}

/** His estimates and the payments recorded in Wave. Reads only. */
export async function loadWaveBooks(deps?: WaveDeps): Promise<WaveBooks> {
  return noted("books", deps, async () => {
    const [estimates, invoices] = await Promise.all([
      readAll<WaveEstimate>("estimates", ESTIMATES, deps),
      readAll<WaveInvoice>("invoices", INVOICES, deps),
    ]);
    return booksFromWave(estimates, invoices);
  });
}

/** His price list as it is in Wave right now. Reads only. */
export async function loadWaveCatalog(deps?: WaveDeps): Promise<Record<string, CatalogProduct>> {
  return noted("catalog", deps, async () =>
    catalogFromWave(await readAll<WaveProduct>("products", PRODUCTS, deps)),
  );
}

/**
 * The same read of his price list with no health note left behind: a read
 * given its own deps is never noted. For the assistant, which may write
 * nothing outside its own tables. Reads only.
 */
export async function readWaveCatalogUnnoted(): Promise<Record<string, CatalogProduct>> {
  return loadWaveCatalog(depsFromEnv());
}

export type WaveCustomer = { id: string; name: string; email: string | null; phone: string | null };
const CUSTOMERS = `customers(page:$page,pageSize:${PAGE}){ pageInfo{totalPages} edges{node{ id name email phone mobile }}}`;

/** His customers in Wave, with no health note left behind. Reads only. */
export async function readWaveCustomersUnnoted(): Promise<WaveCustomer[]> {
  const rows = await readAll<{
    id: string;
    name: string | null;
    email: string | null;
    phone: string | null;
    mobile: string | null;
  }>("customers", CUSTOMERS, depsFromEnv());
  return rows.map((c) => ({
    id: c.id,
    name: (c.name ?? "").trim() || "No name",
    email: c.email?.trim() || null,
    phone: c.phone?.trim() || c.mobile?.trim() || null,
  }));
}

/** The same read of his estimates and payments with no health note left behind. Reads only. */
export async function readWaveBooksUnnoted(): Promise<WaveBooks> {
  return loadWaveBooks(depsFromEnv());
}

export type WaveOwed = {
  id: string;
  invoiceNumber: string | null;
  status: string;
  invoiceDate: string | null;
  dueDate: string | null;
  total: { value: string } | null;
  amountDue: { value: string } | null;
  customer: { name: string | null; email?: string | null } | null;
};
const OWED = `invoices(page:$page,pageSize:${PAGE}){ pageInfo{totalPages} edges{node{ id invoiceNumber status invoiceDate dueDate total{value} amountDue{value} customer{name email} }}}`;

/** Every invoice in Wave with what is still due on it, as Wave says it. No health note. Reads only. */
export async function readWaveInvoicesUnnoted(): Promise<WaveOwed[]> {
  return readAll<WaveOwed>("invoices", OWED, depsFromEnv());
}

/** The smallest read that proves Wave still answers for his business. Noted either way. */
export async function probeWave(
  source: string,
  deps?: WaveDeps,
  host?: string | null,
): Promise<boolean> {
  try {
    await noted(
      source,
      deps,
      async () => {
        const data = await waveRead<{ business: { name: string } | null }>(
          "query($id:ID!){ business(id:$id){ name } }",
          { id: WAVE_BUSINESS_ID },
          deps,
        );
        if (data.business?.name !== WAVE_BUSINESS_NAME)
          throw new WaveError("wrong_business", {
            stage: "business",
            status: null,
            message: data.business ? "a different business answered" : "no business returned",
          });
      },
      host,
    );
    return true;
  } catch {
    return false;
  }
}

export const waveReason = (error: unknown): string =>
  WAVE_REASONS[error instanceof WaveError ? error.kind : "unreachable"];
