/** Prices are canonical currency units. Time is the UTC close boundary in seconds. */
export type Bar = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};
export type Target = { price: number; share: number };
export type Setup = {
  entry: number;
  stop: number;
  targets: Target[];
  market: boolean;
  tag: string;
};
export type Fill = {
  time: number;
  price: number;
  qty: number;
  fee: number;
  kind: "entry" | "target" | "stop" | "manual" | "settlement";
};
export type State = {
  time: number;
  price: number;
  tick: number;
  status: "waiting" | "pending" | "open" | "partial" | "closed" | "cancelled";
  setup?: Setup;
  side: 1 | -1;
  order: "market" | "limit" | "stop-entry";
  entry: number;
  stop: number;
  initialRisk: number;
  remaining: number;
  targets: { price: number; qty: number }[];
  gross: number;
  fees: number;
  fills: Fill[];
  notes: string[];
};
export const feeRate = 0.0005;
export const initial = (
  time: number,
  price: number,
  tick = 0.00000001,
): State => ({
  time,
  price,
  tick,
  status: "waiting",
  side: 1,
  order: "market",
  entry: 0,
  stop: 0,
  initialRisk: 0,
  remaining: 0,
  targets: [],
  gross: 0,
  fees: 0,
  fills: [],
  notes: [],
});
const copy = <T>(value: T): T => structuredClone(value);
const finitePrice = (x: number) => Number.isFinite(x) && x > 0;
const live = (s: State) => s.status === "open" || s.status === "partial";
export const realized = (s: State) =>
  s.initialRisk ? (s.gross - s.fees) / s.initialRisk : 0;
export const floating = (s: State) =>
  s.initialRisk
    ? (s.side * (s.price - s.entry) * s.remaining) / s.initialRisk
    : 0;
function checkTargets(list: Target[], reference: number, side: number) {
  if (
    list.length < 1 ||
    list.length > 3 ||
    list.some(
      (x) =>
        !finitePrice(x.price) ||
        side * (x.price - reference) <= 0 ||
        !Number.isFinite(x.share) ||
        x.share <= 0,
    ) ||
    Math.abs(list.reduce((n, x) => n + x.share, 0) - 100) > 1e-7
  )
    throw Error(
      "Choose one to three favorable targets with positive allocations totaling 100%.",
    );
}
function allocate(list: Target[], qty: number, side: number) {
  let left = qty;
  return [...list]
    .sort((a, b) => side * (a.price - b.price))
    .map((t, i) => {
      const size =
        i === list.length - 1
          ? left
          : Math.min(left, Math.floor(((qty * t.share) / 100) * 1e10) / 1e10);
      if (size <= 0) throw Error("Target allocation is too small.");
      left -= size;
      return { price: t.price, qty: size };
    });
}
function fill(s: State, price: number, qty: number, kind: Fill["kind"]) {
  const fee = Math.abs(price * qty) * feeRate;
  s.fees += fee;
  s.fills.push({ time: s.time, price, qty, fee, kind });
}
function enter(s: State, price: number) {
  const plan = s.setup!;
  if (
    s.side * (price - plan.stop) <= 0 ||
    plan.targets.some((t) => s.side * (t.price - price) <= 0)
  ) {
    s.status = "cancelled";
    s.notes.push("Opening gap crossed the protective bracket.");
    return;
  }
  s.entry = price;
  s.stop = plan.stop;
  s.initialRisk = Math.abs(price - plan.stop);
  s.remaining = 1;
  s.targets = allocate(plan.targets, 1, s.side);
  s.status = "open";
  fill(s, price, 1, "entry");
}
export function place(prev: State, plan: Setup) {
  if (!["waiting", "cancelled", "pending"].includes(prev.status))
    throw Error("Only one filled position is allowed.");
  const s = copy(prev);
  const entry = plan.market ? s.price : plan.entry;
  if (
    !finitePrice(entry) ||
    !finitePrice(plan.stop) ||
    Math.abs(entry - plan.stop) < s.tick * (1 - 1e-7)
  )
    throw Error("Place the stop at least one price increment from entry.");
  s.side = entry > plan.stop ? 1 : -1;
  checkTargets(plan.targets, entry, s.side);
  s.setup = copy({ ...plan, entry });
  s.stop = plan.stop;
  s.order = plan.market
    ? "market"
    : s.side * (entry - s.price) <= 0
      ? "limit"
      : "stop-entry";
  if (s.order === "market") enter(s, entry);
  else s.status = "pending";
  return s;
}
export function cancel(prev: State) {
  if (prev.status !== "pending") throw Error("There is no pending setup.");
  return {
    ...prev,
    status: "cancelled" as const,
    notes: [...prev.notes, "Pending setup cancelled."],
  };
}
function exit(s: State, price: number, qty: number, kind: Fill["kind"]) {
  qty = Math.min(qty, s.remaining);
  s.gross += s.side * (price - s.entry) * qty;
  s.remaining -= qty;
  fill(s, price, qty, kind);
  if (s.remaining < 1e-12) {
    s.remaining = 0;
    s.targets = [];
    s.status = "closed";
  } else s.status = "partial";
}
export function moveStop(prev: State, price: number) {
  if (
    !live(prev) ||
    !finitePrice(price) ||
    prev.side * (prev.price - price) <= 0
  )
    throw Error(
      "The stop must be on the protective side of the current price.",
    );
  return { ...prev, stop: price };
}
export function setTargets(prev: State, targets: Target[]) {
  if (!live(prev)) throw Error("Open a position first.");
  checkTargets(
    targets,
    prev.side === 1
      ? Math.max(prev.price, prev.entry)
      : Math.min(prev.price, prev.entry),
    prev.side,
  );
  return { ...prev, targets: allocate(targets, prev.remaining, prev.side) };
}
export function close(
  prev: State,
  fraction = 1,
  kind: "manual" | "settlement" = "manual",
) {
  if (
    !live(prev) ||
    !Number.isFinite(fraction) ||
    fraction <= 0 ||
    fraction > 1
  )
    throw Error("Choose a closing fraction above zero and at most one.");
  const s = copy(prev);
  exit(s, s.price, s.remaining * fraction, kind);
  if (s.remaining) {
    const shares = prev.targets.map((t) => ({
      price: t.price,
      share: (100 * t.qty) / prev.remaining,
    }));
    s.targets = allocate(shares, s.remaining, s.side);
  }
  return s;
}
export const settle = (s: State) =>
  live(s) ? close(s, 1, "settlement") : s.status === "pending" ? cancel(s) : s;
function opening(s: State, open: number) {
  if (s.status === "pending") {
    const delta = s.side * (open - s.setup!.entry);
    if (s.order === "limit" ? delta <= 0 : delta >= 0) enter(s, open);
  }
  if (!live(s)) return;
  if (s.side * (open - s.stop) <= 0) {
    exit(s, open, s.remaining, "stop");
    return;
  }
  while (s.targets.length && s.side * (open - s.targets[0].price) >= 0) {
    const target = s.targets.shift()!;
    exit(s, open, target.qty, "target");
  }
}
function leg(s: State, from: number, to: number) {
  if (s.status === "pending") {
    const e = s.setup!.entry;
    if (Math.min(from, to) > e || Math.max(from, to) < e) return;
    enter(s, e);
    from = e;
  }
  if (!live(s)) return;
  if (s.side * (to - from) < 0) {
    if (s.side * (to - s.stop) <= 0) exit(s, s.stop, s.remaining, "stop");
    return;
  }
  while (s.targets.length && s.side * (to - s.targets[0].price) >= 0) {
    const t = s.targets.shift()!;
    exit(s, t.price, t.qty, "target");
  }
}
export function minute(prev: State, b: Bar): State {
  if (
    b.t !== prev.time ||
    !Number.isSafeInteger(b.t) ||
    ![b.o, b.h, b.l, b.c].every(finitePrice) ||
    b.h < Math.max(b.o, b.c) ||
    b.l > Math.min(b.o, b.c) ||
    b.v < 0 ||
    !Number.isFinite(b.v)
  )
    throw Error("Minute coverage interrupted. Playback paused.");
  // Append-only fill arrays are copied only while a position can change.
  const base = { ...prev, time: b.t + 60, price: b.c };
  if (!live(base) && base.status !== "pending") return base;
  const started = copy(base);
  opening(started, b.o);
  if (!live(started) && started.status !== "pending") return started;
  const paths = [
    [b.h, b.l, b.c],
    [b.l, b.h, b.c],
  ];
  if (started.status === "pending") {
    const e = started.setup!.entry;
    if (e >= b.l && e <= b.h) {
      paths.push([e, b.l, b.h, b.c], [e, b.h, b.l, b.c]);
      // A favorable extreme can precede entry. A later rebound may reach
      // only a prefix of the targets before closing inside the bar.
      for (const target of started.setup!.targets) {
        if (target.price >= b.l && target.price <= b.h) {
          paths.push(
            [b.h, b.l, target.price, b.c],
            [b.l, b.h, target.price, b.c],
          );
        }
      }
    }
  }
  const results = paths.map((path) => {
    const s = copy(started);
    let from = b.o;
    for (const to of path) {
      leg(s, from, to);
      from = to;
    }
    return s;
  });
  const score = (s: State) => realized(s) + floating(s);
  // Prefer the direct protective stop on ties, including in a gap-free mirror.
  results.sort(
    (a, b) => score(a) - score(b) || a.fills.length - b.fills.length,
  );
  const worst = results[0];
  if (
    results.some((s) => JSON.stringify(s.fills) !== JSON.stringify(worst.fills))
  )
    worst.notes.push(
      "Ambiguous minute at " +
        worst.time +
        ". The least favorable reachable fill order was applied.",
    );
  return worst;
}
export const durations: Record<string, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1D": 86400,
  "1W": 604800,
};
export function bucket(t: number, interval: string) {
  const d = durations[interval],
    shift = interval === "1W" ? 259200 : 0;
  return Math.floor((t + shift) / d) * d - shift;
}
export function aggregate(bars: Bar[], interval: string, cursor: number) {
  const out: Bar[] = [];
  for (const b of bars) {
    if (b.t + 60 > cursor) break;
    const t = bucket(b.t, interval),
      last = out.at(-1);
    if (last?.t === t) {
      last.h = Math.max(last.h, b.h);
      last.l = Math.min(last.l, b.l);
      last.c = b.c;
      last.v += b.v;
    } else out.push({ ...b, t });
  }
  return out;
}
