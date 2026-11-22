import { openDB, type DBSchema } from "idb";
import type { Manifest, Page, Source } from "./api";
import {
  durations,
  realized,
  type Bar,
  type State,
  type Setup,
} from "./engine";
export type Drawing = {
  kind: "level" | "trend" | "rr";
  points: { t: number; p: number }[];
};
export type Frame = {
  action: string;
  state: State;
  interval: string;
  drawings: Drawing[];
  context: string[];
  baseAt: number;
};
export type Attempt = {
  id: string;
  version: 1;
  revision: number;
  created: number;
  finished?: number;
  manifest: Manifest;
  mode: "Arcade" | "Practice";
  entryInterval: string;
  events: Frame[];
  minutes: string[];
  status: "active" | "trade" | "skipped" | "expired" | "abandoned";
  source?: Source;
  draft?: Setup;
};
export type Prefs = {
  ema: number;
  rsi: number;
  showEMA: boolean;
  showRSI: boolean;
  volume: boolean;
};
export const defaults: Prefs = {
  ema: 20,
  rsi: 14,
  showEMA: true,
  showRSI: false,
  volume: true,
};
interface Archive extends DBSchema {
  attempts: { key: string; value: Attempt };
  chunks: { key: string; value: Page };
  seen: { key: string; value: string };
  meta: { key: string; value: string | Prefs };
}
const connect = () =>
  openDB<Archive>("orunara", 2, {
    upgrade(db, _old, _new, tx) {
      for (const name of ["attempts", "chunks", "seen", "meta"] as const)
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      if (_old === 1) {
        void tx
          .objectStore("attempts")
          .getAll()
          .then((rows) =>
            Promise.all(
              rows.map((a) =>
                tx
                  .objectStore("seen")
                  .put(
                    a.manifest.scenario.episode,
                    a.manifest.scenario.episode,
                  ),
              ),
            ),
          );
      }
    },
  });
let connection: ReturnType<typeof connect> | undefined;
const database = () =>
  (connection ??= connect().catch((error) => {
    connection = undefined;
    throw error;
  }));
export const last = (a: Attempt) => a.events[a.events.length - 1];
export async function all() {
  return (await database()).getAll("attempts");
}
export async function active() {
  const db = await database(),
    id = await db.get("meta", "active");
  return typeof id === "string" ? db.get("attempts", id) : undefined;
}
export async function seen() {
  return new Set(await (await database()).getAll("seen"));
}
export async function prefs() {
  return (
    ((await (await database()).get("meta", "preferences")) as Prefs) || defaults
  );
}
export async function setPrefs(p: Prefs) {
  await (await database()).put("meta", p, "preferences");
}
export async function chunk(key: string) {
  const value = await (await database()).get("chunks", key);
  if (!value) throw Error("Replay evidence is missing.");
  return value;
}
export async function save(a: Attempt, pages: Page[] = []) {
  const db = await database(),
    tx = db.transaction(["attempts", "chunks", "meta", "seen"], "readwrite");
  try {
    const prev = await tx.objectStore("attempts").get(a.id),
      other = await tx.objectStore("meta").get("active");
    if ((prev?.revision ?? 0) !== a.revision || (other && other !== a.id))
      throw Error(
        "Another tab changed the active session. Reload to continue.",
      );
    if (
      !prev &&
      (await tx.objectStore("seen").get(a.manifest.scenario.episode))
    )
      throw Error("This episode was already opened in another tab.");
    const next = { ...a, revision: a.revision + 1 };
    for (const p of pages)
      if (!(await tx.objectStore("chunks").getKey(p.key)))
        await tx.objectStore("chunks").put(p, p.key);
    await tx.objectStore("attempts").put(next, next.id);
    await tx
      .objectStore("seen")
      .put(a.manifest.scenario.episode, a.manifest.scenario.episode);
    if (a.status === "active") await tx.objectStore("meta").put(a.id, "active");
    else await tx.objectStore("meta").delete("active");
    await tx.done;
    return next;
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    if (e instanceof DOMException && e.name === "QuotaExceededError")
      throw Error(
        "Browser storage is full. Export history and free space before continuing.",
      );
    throw e;
  }
}
export async function clearData() {
  const db = await database(),
    tx = db.transaction(["attempts", "chunks", "meta", "seen"], "readwrite");
  for (const name of tx.objectStoreNames) await tx.objectStore(name).clear();
  await tx.done;
}
export async function archive() {
  const db = await database(),
    tx = db.transaction(["attempts", "chunks", "seen", "meta"]);
  return {
    format: "orunara-history/1",
    attempts: await tx.objectStore("attempts").getAll(),
    chunks: await tx.objectStore("chunks").getAll(),
    seen: await tx.objectStore("seen").getAll(),
    preferences: await tx.objectStore("meta").get("preferences"),
  };
}
type Exported = Awaited<ReturnType<typeof archive>>;
const idString = (s: unknown) =>
  typeof s === "string" && s.length > 0 && s.length < 150;
const validBar = (b: Bar) =>
  Number.isSafeInteger(b.t) &&
  [b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) &&
  b.l > 0 &&
  b.h >= Math.max(b.o, b.c) &&
  b.l <= Math.min(b.o, b.c) &&
  b.v >= 0;
function validPlan(p: Setup) {
  return (
    !!p &&
    typeof p.market === "boolean" &&
    typeof p.tag === "string" &&
    Number.isFinite(p.entry) &&
    p.entry > 0 &&
    Number.isFinite(p.stop) &&
    p.stop > 0 &&
    Array.isArray(p.targets) &&
    p.targets.length > 0 &&
    p.targets.length <= 3 &&
    p.targets.every(
      (t) =>
        Number.isFinite(t.price) && t.price > 0 && Number.isFinite(t.share),
    )
  );
}
function validateArchive(x: Exported) {
  if (
    x?.format !== "orunara-history/1" ||
    ![x.attempts, x.chunks, x.seen].every(Array.isArray) ||
    x.seen.some((s) => !idString(s))
  )
    throw Error("Unsupported history file.");
  const keys = new Set<string>();
  for (const p of x.chunks) {
    if (
      !idString(p.key) ||
      keys.has(p.key) ||
      !Array.isArray(p.bars) ||
      p.bars.length > 2048 ||
      !p.bars.every((b, i) => validBar(b) && (!i || b.t > p.bars[i - 1].t))
    )
      throw Error("Invalid candle evidence.");
    keys.add(p.key);
  }
  const ids = new Set<string>(),
    episodes = new Set<string>();
  let actives = 0;
  for (const a of x.attempts) {
    const s = a.manifest?.scenario;
    if (
      a.version !== 1 ||
      !Number.isFinite(a.created) ||
      (a.status !== "active" && !Number.isFinite(a.finished)) ||
      (a.draft !== undefined && !validPlan(a.draft)) ||
      !idString(a.id) ||
      ids.has(a.id) ||
      !s ||
      !idString(s.id) ||
      !idString(s.episode) ||
      episodes.has(s.episode) ||
      !x.seen.includes(s.episode) ||
      !["real", "synthetic"].includes(s.origin) ||
      !Number.isSafeInteger(s.anchor) ||
      !(Number(s.priceE8) > 0) ||
      !["Practice", "Arcade"].includes(a.mode) ||
      !["active", "trade", "skipped", "expired", "abandoned"].includes(
        a.status,
      ) ||
      !Number.isInteger(a.revision) ||
      !durations[a.entryInterval] ||
      !Array.isArray(a.events) ||
      !a.events.length ||
      !Array.isArray(a.minutes) ||
      !a.minutes.every((k) => keys.has(k))
    )
      throw Error("Invalid or conflicting attempt.");
    ids.add(a.id);
    episodes.add(s.episode);
    if (a.status === "active") actives++;
    let cursor = s.anchor;
    for (const f of a.events) {
      const st = f.state;
      if (
        !idString(f.action) ||
        !durations[f.interval] ||
        !st ||
        ![
          "waiting",
          "cancelled",
          "pending",
          "open",
          "partial",
          "closed",
        ].includes(st.status) ||
        ![1, -1].includes(st.side) ||
        !Number.isFinite(st.tick) ||
        st.tick <= 0 ||
        !Number.isFinite(st.remaining) ||
        st.remaining < 0 ||
        st.remaining > 1 ||
        !Number.isSafeInteger(f.baseAt) ||
        f.baseAt > st.time ||
        f.baseAt < s.anchor ||
        !Number.isFinite(st.entry) ||
        !Number.isFinite(st.stop) ||
        (["open", "partial", "closed", "pending"].includes(st.status) &&
          !validPlan(st.setup!)) ||
        !Number.isSafeInteger(st.time) ||
        st.time < cursor ||
        !Number.isFinite(st.price) ||
        !Number.isFinite(st.fees) ||
        !Number.isFinite(st.gross) ||
        !Number.isFinite(st.initialRisk) ||
        !Array.isArray(st.targets) ||
        !st.targets.every(
          (t) =>
            Number.isFinite(t.price) &&
            t.price > 0 &&
            Number.isFinite(t.qty) &&
            t.qty > 0,
        ) ||
        !Array.isArray(st.notes) ||
        !st.notes.every((n) => typeof n === "string") ||
        !Array.isArray(st.fills) ||
        !st.fills.every(
          (fill) =>
            Number.isFinite(fill.fee) &&
            Number.isFinite(fill.qty) &&
            Number.isFinite(fill.price),
        ) ||
        !Array.isArray(f.drawings) ||
        !f.drawings.every(
          (d) =>
            ["level", "trend", "rr"].includes(d.kind) &&
            d.points?.length &&
            d.points.every((p) => Number.isFinite(p.t) && Number.isFinite(p.p)),
        ) ||
        !f.context?.length ||
        !f.context.every((k) => keys.has(k))
      )
        throw Error("Invalid replay decision or referenced evidence.");
      cursor = st.time;
    }
  }
  if (actives > 1) throw Error("More than one active attempt in file.");
}
export async function restore(value: unknown) {
  const x = value as Exported;
  validateArchive(x);
  const db = await database(),
    tx = db.transaction(["attempts", "chunks", "seen", "meta"], "readwrite");
  let added = 0;
  try {
    for (const p of x.chunks) {
      const old = await tx.objectStore("chunks").get(p.key);
      if (old && JSON.stringify(old) !== JSON.stringify(p))
        throw Error("Conflicting candle content.");
      if (!old) await tx.objectStore("chunks").put(p, p.key);
    }
    for (const a of x.attempts) {
      const old = await tx.objectStore("attempts").get(a.id);
      if (old) {
        if (JSON.stringify(old) !== JSON.stringify(a))
          throw Error("An attempt ID has conflicting content.");
        continue;
      }
      if (await tx.objectStore("seen").get(a.manifest.scenario.episode))
        throw Error("Conflicting attempt for an existing episode.");
      if (a.status === "active") {
        if (await tx.objectStore("meta").get("active"))
          throw Error("Finish your active session before importing this one.");
        await tx.objectStore("meta").put(a.id, "active");
      }
      await tx.objectStore("attempts").add(a, a.id);
      added++;
    }
    if (
      x.preferences &&
      typeof x.preferences === "object" &&
      !(await tx.objectStore("meta").get("preferences"))
    ) {
      const p = x.preferences;
      if (
        ![p.ema, p.rsi].every(
          (n) => Number.isInteger(n) && n >= 2 && n <= 200,
        ) ||
        ![p.showEMA, p.showRSI, p.volume].every((v) => typeof v === "boolean")
      )
        throw Error("Invalid indicator preferences.");
      await tx.objectStore("meta").put(p, "preferences");
    }
    for (const s of x.seen) await tx.objectStore("seen").put(s, s);
    await tx.done;
    return added;
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  }
}
export function metrics(attempts: Attempt[]) {
  const trades = attempts
    .filter((a) => a.status === "trade")
    .sort((a, b) => a.finished! - b.finished!);
  let sum = 0,
    peak = 0,
    dd = 0,
    gain = 0,
    loss = 0,
    wins = 0;
  const curve = [0];
  for (const a of trades) {
    const r = realized(last(a).state);
    sum += r;
    peak = Math.max(peak, sum);
    dd = Math.max(dd, peak - sum);
    if (r > 0) {
      gain += r;
      wins++;
    } else loss -= r;
    curve.push(sum);
  }
  const n = trades.length;
  return {
    n,
    sum,
    avg: n ? sum / n : 0,
    win: n ? wins / n : 0,
    pf: loss ? gain / loss : null,
    dd,
    curve,
  };
}
