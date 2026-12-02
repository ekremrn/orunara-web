import { fromBinary } from "@bufbuild/protobuf";
import {
  CandlePageSchema,
  SessionSchema,
  type CandlePage,
  type Session,
} from "./generated/candles_pb";
import { bucket, durations, type Bar } from "./engine";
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
  symbol: string;
  anchor: number;
  origin: string;
};
export type Page = {
  bars: Bar[];
  key: string;
  /** Resume cursor: the next `from`, or zero when the window is exhausted. */
  next: number;
  ranges: { start: number; end: number }[];
};
export type SessionData = {
  manifest: Manifest;
  history: Page;
  minutes: Page;
};
export type Filters = {
  style: string;
  interval: string;
  volatility: string;
  regime: string;
};
const base = (import.meta.env?.VITE_API_BASE || "/api").replace(/\/$/, "");
class MissingScenarioError extends Error {}
export class RetryLaterError extends Error {
  constructor(seconds: number) {
    super(`Please try again in ${seconds} seconds.`);
  }
}
const cooldowns = { select: 0, api: 0, chart: 0 };
async function request(path: string, options?: RequestInit) {
  const group = path.startsWith("/scenarios/select?") ? "select" : "api";
  const chart = /\/(history|minutes|aftermath|session)(\?|$)/.test(path);
  const until = Math.max(cooldowns[group], chart ? cooldowns.chart : 0);
  if (until > Date.now())
    throw new RetryLaterError(Math.ceil((until - Date.now()) / 1000));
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
    const retry = r.headers.get("Retry-After");
    if (r.status === 429 || (r.status === 503 && retry !== null)) {
      const delay = retry === null ? 60 : /^\d+$/.test(retry)
        ? Number(retry) : Math.ceil((Date.parse(retry) - Date.now()) / 1000);
      const seconds = Number.isFinite(delay) ? Math.max(1, delay) : 60;
      const bucket = r.status === 503 && chart ? "chart" : group;
      cooldowns[bucket] = Math.max(cooldowns[bucket], Date.now() + seconds * 1000);
      throw new RetryLaterError(seconds);
    }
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
  const query = new URLSearchParams({ market: "crypto-spot", include: "manifest" });
  for (const [key, value] of Object.entries(filters || {}))
    if (value && key !== "interval") query.set(key, value);
  const response = await request("/scenarios/select?" + query, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([...seen]),
  });
  const selected: Manifest | Scenario = await response.json();
  return "scenario" in selected ? selected : manifest(selected.id);
}
export const decodeWire = (bytes: Uint8Array) =>
  fromBinary(CandlePageSchema, bytes);
function decodePage(page: CandlePage): Page {
  const units = (v: bigint) =>
    Number(v / 100000000n) + Number(v % 100000000n) / 1e8;
  return {
    key: page.fingerprint,
    next: Number(page.nextCursor),
    ranges: (page.ranges ?? []).map((r) => ({
      start: Number(r.start),
      end: Number(r.end),
    })),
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
export const decode = (bytes: Uint8Array) => decodePage(decodeWire(bytes));
/** A page serves `t` only while a recorded bar opens exactly at or before it. */
export const covered = (p: Page, t: number) =>
  p.bars.length > 0 &&
  t >= p.bars[0].t &&
  t <= p.bars[p.bars.length - 1].t;
export async function session(id: string): Promise<SessionData> {
  const s: Session = fromBinary(
    SessionSchema,
    new Uint8Array(
      await (await request("/scenarios/" + id + "/session")).arrayBuffer(),
    ),
  );
  if (!s.manifest || !s.history || !s.minutes)
    throw Error("The data service sent an incomplete session.");
  const m = s.manifest;
  return {
    manifest: {
      scenario: {
        id: m.id,
        episode: m.episode,
        style: m.style,
        interval: m.interval,
        volatility: m.volatility,
        regime: m.regime,
        origin: m.origin,
        anchor: Number(m.anchor),
        end: Number(m.end),
        priceE8: m.priceE8.toString(),
        historyStart: Number(m.historyStart),
      },
      verifiedEnd: Number(m.verifiedEnd),
      archiveEnd: m.archiveEnd,
      market: m.market,
      rule: m.rule,
    },
    history: decodePage(s.history),
    minutes: decodePage(s.minutes),
  };
}
export async function aftermath(id: string, cursor: number, limit = 1440) {
  const q = new URLSearchParams({
    cursor: String(cursor),
    limit: String(limit),
  });
  return decode(
    new Uint8Array(
      await (
        await request("/scenarios/" + id + "/aftermath?" + q)
      ).arrayBuffer(),
    ),
  );
}
export async function candles(
  id: string,
  part: "history" | "minutes",
  interval: string,
  to: number,
  from?: number,
  limit = 256,
) {
  const q = new URLSearchParams({
    to: String(to),
    limit: String(limit),
  });
  if (part === "history") q.set("interval", interval);
  q.set(
    "from",
    String(Math.max(0, from ?? bucket(to - 1, interval) - (limit - 1) * durations[interval])),
  );
  return decode(
    new Uint8Array(
      await (
        await request("/scenarios/" + id + "/" + part + "?" + q)
      ).arrayBuffer(),
    ),
  );
}
