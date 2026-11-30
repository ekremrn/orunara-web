import { fromBinary } from "@bufbuild/protobuf";
import { CandlePageSchema } from "./generated/candles_pb";
import type { Bar } from "./engine";
export type Scenario = {
  id: string;
  episode: string;
  style: string;
  interval: string;
  volatility: string;
  regime: string;
  origin: string;
  anchor: number;
  end: number;
  priceE8: string;
  historyStart: number;
};
export type Manifest = {
  scenario: Scenario;
  verifiedEnd: number;
  archiveEnd: boolean;
  market: string;
  rule: string;
};
export type Source = {
  venue: string;
  symbol: string;
  anchor: number;
  origin: string;
};
export type Page = { bars: Bar[]; key: string; next: number };
export type Filters = {
  style: string;
  interval: string;
  volatility: string;
  regime: string;
};
const base = (import.meta.env?.VITE_API_BASE || "/api").replace(/\/$/, "");
class MissingScenarioError extends Error {}
async function request(path: string, options?: RequestInit) {
  let r: Response;
  try {
    r = await fetch(base + path, options);
  } catch {
    throw Error(
      "Cannot reach the data service. Check the local connection and retry.",
    );
  }
  if (!r.ok) {
    const problem = await r.json().catch(() => ({}));
    if (r.status === 404 && problem.code === "not_ready")
      throw new MissingScenarioError(problem.message);
    throw Error(problem.message || "The data service is unavailable.");
  }
  return r;
}
export const manifest = async (id: string): Promise<Manifest> =>
  (await request("/scenarios/" + id + "/manifest")).json();
export const source = async (id: string): Promise<Source> =>
  (await request("/scenarios/" + id + "/source")).json();
export async function previousSource(id: string, saved?: Source) {
  if (saved) return saved;
  try {
    return await source(id);
  } catch (error) {
    if (error instanceof MissingScenarioError) return undefined;
    throw error;
  }
}
export async function select(seen: Set<string>, filters?: Filters) {
  const query = new URLSearchParams({ market: "crypto-spot" });
  for (const [key, value] of Object.entries(filters || {}))
    if (value && key !== "interval") query.set(key, value);
  const response = await request("/scenarios/select?" + query, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([...seen]),
  });
  return (await response.json()) as Scenario;
}
export const decodeWire = (bytes: Uint8Array) =>
  fromBinary(CandlePageSchema, bytes);
export function decode(bytes: Uint8Array): Page {
  const page = decodeWire(bytes);
  const units = (v: bigint) =>
    Number(v / 100000000n) + Number(v % 100000000n) / 1e8;
  return {
    key: page.fingerprint,
    next: Number(page.nextCursor),
    bars: page.bars.map((b) => ({
      t: Number(b.openUtcSeconds),
      o: units(b.openE8),
      h: units(b.highE8),
      l: units(b.lowE8),
      c: units(b.closeE8),
      v: units(b.volumeE8),
    })),
  };
}
export async function candles(
  id: string,
  part: "history" | "minutes",
  cursor: number,
  interval: string,
  before = cursor,
  limit = 256,
) {
  const q = new URLSearchParams({
    cursor: String(cursor),
    interval,
    before: String(before),
    limit: String(limit),
  });
  return decode(
    new Uint8Array(
      await (
        await request("/scenarios/" + id + "/" + part + "?" + q)
      ).arrayBuffer(),
    ),
  );
}
