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
async function request(path: string) {
  let r: Response;
  try {
    r = await fetch(base + path);
  } catch {
    throw Error(
      "Cannot reach the data service. Check the local connection and retry.",
    );
  }
  if (!r.ok) {
    const problem = await r.json().catch(() => ({}));
    throw Error(problem.message || "The data service is unavailable.");
  }
  return r;
}
export const manifest = async (id: string): Promise<Manifest> =>
  (await request("/scenarios/" + id + "/manifest")).json();
export const source = async (id: string): Promise<Source> =>
  (await request("/scenarios/" + id + "/source")).json();
export async function select(seen: Set<string>, filters?: Filters) {
  let after = "",
    total = 0,
    selected: Scenario | undefined,
    count = 0,
    pending = 0,
    eligible = 0;
  do {
    const q = new URLSearchParams({ after, market: "crypto-spot" });
    for (const [k, v] of Object.entries(filters || {}))
      if (v && k !== "interval") q.set(k, v);
    const data = await (await request("/scenarios?" + q)).json();
    for (const s of data.items as Scenario[]) {
      total++;
      if (!seen.has(s.episode) && Math.random() < 1 / ++count) selected = s;
    }
    after = data.next;
    pending = data.pending;
    eligible = data.eligible;
  } while (after);
  if (!selected)
    throw Error(
      total
        ? "You've completed all currently available scenarios"
        : pending
          ? "Scenario data is being prepared."
          : !eligible
            ? "Insufficient verified market coverage."
            : "No scenarios match these filters.",
    );
  return selected;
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
