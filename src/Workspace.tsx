import { RetryLaterError } from "./api";
import { useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  StepForward,
  ChevronsRight,
  SlidersHorizontal,
  MousePointer2,
  Minus,
  Slash,
  ScanLine,
  Plus,
  ArrowRight,
  Clock3,
  Layers,
  Undo2,
  X,
} from "lucide-react";
import { chartStep, type ChartStepFrame } from "./chartStep";
import { ResultDialog } from "./ResultDialog";
import { Chart, type Level } from "./Chart";
import { candles, manifest, source, type Page } from "./api";
import {
  cancel,
  close,
  durations,
  floating,
  minute,
  moveStop,
  outstanding,
  place,
  realized,
  setTargets,
  settle,
  type Bar,
  type Setup,
  type State,
} from "./engine";
import { appendMinutes, evidence, utc } from "./data";
import {
  chunk,
  defaults,
  last,
  prefs,
  save,
  setPrefs,
  type Attempt,
  type Drawing,
  type Frame,
  type Prefs,
} from "./records";
import { Btn, Numeric, Select, signed } from "./ui";
type Props = {
  attempt: Attempt;
  onSave: (a: Attempt) => void;
  next: () => void;
  openingNext: boolean;
  leave: () => void;
  replay?: boolean;
  openReplay: (playTrade?: boolean) => void;
  playTrade?: boolean;
  notify: (s: string) => void;
  /** First-time visitor who has never completed a trade in this browser. */
  novice?: boolean;
};
function timeSpan(seconds: number, compact = false) {
  let minutes = Math.max(0, Math.floor(seconds / 60));
  const units = [[1440, "day", "d"], [60, "hour", "h"], [1, "minute", "m"]] as const;
  const parts: string[] = [];
  for (const [size, name, suffix] of units) {
    const count = Math.floor(minutes / size);
    minutes %= size;
    if (count) parts.push(compact ? count + suffix : count + " " + name + (count === 1 ? "" : "s"));
  }
  return parts.join(" ") || (compact ? "0m" : "0 minutes");
}

function usesDefaultTarget(plan: Setup) {
  if (plan.targets.length !== 1) return false;
  if (plan.manualTarget !== undefined) return !plan.manualTarget;
  const suggested = plan.entry + 2 * (plan.entry - plan.stop);
  return Math.abs(plan.targets[0].price - suggested) <= 1e-8;
}

function marketDraftAt(plan: Setup, price: number): Setup {
  if (!plan.market || plan.entry === price) return plan;
  const targets = usesDefaultTarget(plan)
    ? [{ price: price + 2 * (price - plan.stop), share: 100 }]
    : plan.targets;
  return { ...plan, entry: price, targets };
}

export function Workspace({
  attempt,
  onSave,
  next,
  openingNext, leave,
  replay = false,
  openReplay,
  playTrade = false,
  notify,
  novice = false,
}: Props) {
  const ref = useRef(attempt);
  ref.current = attempt;
  const [index, setIndex] = useState(() =>
      playTrade
        ? Math.max(
            0,
            attempt.events.findIndex((frame) => frame.state.fills.length > 0) -
              1,
          )
        : 0,
    ),
    [bars, setBars] = useState<Bar[]>([]),
    [options, setOptions] = useState<Prefs>(defaults),
    [panel, setPanel] = useState<"setup" | "indicators" | null>(null),
    [tool, setTool] = useState("browse"),
    [first, setFirst] = useState<{ t: number; p: number } | null>(null);
  const [playing, setPlaying] = useState(playTrade),
    [speed, setSpeed] = useState("1"),
    [working, setBusy] = useState(false),
    [confirmEnd, setConfirmEnd] = useState(false),
    [stepFrames, setStepFrames] = useState<ChartStepFrame[]>([]),
    [resultDismissed, setResultDismissed] = useState(replay);
  const [drawTools, setDrawTools] = useState(false);
  const [observation, setObservation] = useState<{bars: Bar[]; cursor: number; price: number}>();
  const guided = novice && !replay && attempt.status === "active";
  const [coach, setCoach] = useState(() =>
    guided && !localStorage.getItem("orunara.coach"),
  );
  const lock = useRef(false),
    alive = useRef(true),
    cache = useRef(new Map<string, Page>()),
    firstMinutes = useRef<Promise<Page> | null>(null),
    prefetch = useRef<Page | null>(null),
    olderEnd = useRef("");
  const a = attempt,
    sc = a.manifest.scenario,
    f = replay ? a.events[Math.min(index, a.events.length - 1)] : last(a),
    preview = stepFrames[0],
    busy = working || !!preview,
    st = preview?.state ?? f.state,
    m = 100 / (Number(sc.priceE8) / 1e8),
    finished = a.status !== "active" && !preview,
    readonly = replay || finished || !!preview,
    live = st.status === "open" || st.status === "partial";
  const quickEntry = live && st.fills.length === 1 && st.fills[0].time === st.time
    ? a.events.findIndex(frame => frame.state.time === st.time && ["Open long", "Open short"].includes(frame.action))
    : -1;
  function correctEntry(side?: number) {
    pause();
    void perform(async () => {
      const old = ref.current;
      if (quickEntry < 1 || old !== a) return;
      const base = old.events[quickEntry - 1].state;
      const state = side ? place(base, original(side)) : base;
      const frame = {...last(old), state, action: side ? (side === 1 ? "Open long" : "Open short") : "Undo entry"};
      await commit({...old, events: [...old.events.slice(0,quickEntry), frame]});
    });
  }
  const draft =
      !live && !readonly && a.draft
        ? marketDraftAt(a.draft, st.price)
        : undefined,
    levels: Level[] = [];
  const targets = outstanding(st);
  const usedIds = new Set([
    ...targets.map((t) => t.id),
    ...st.fills
      .filter((f) => f.kind === "target")
      .map((f, i) => f.targetId ?? i + 1),
  ]);
  const nextId = [1, 2, 3].find((id) => !usedIds.has(id));
  const shownDraft = !readonly && draft;
  if (shownDraft || live || st.status === "pending") {
    const plan = shownDraft || st.setup!;
    levels.push(
      {
        name: "Entry",
        p: shownDraft ? plan.entry : st.entry || plan.entry,
        color: "#e6c98d",
        editable: !!shownDraft && !plan.market,
      },
      {
        name: "Stop",
        p: shownDraft ? plan.stop : st.stop,
        color: "#f17d89",
        editable: !readonly && (!!shownDraft || live),
      },
      ...(shownDraft || st.status === "pending" ? plan.targets : targets).map(
        (t, i) => ({
          name: "TP " + (shownDraft ? i + 1 : (t.id ?? i + 1)),
          share: "qty" in t ? (100 * Number(t.qty)) / st.remaining : t.share,
          p: t.price,
          color: "#54dca8",
          editable: !readonly && (!!shownDraft || live),
        }),
      ),
    );
  }
  useEffect(() => {
    alive.current = true;
    if (!replay && a.status === "active" && !a.minutes.length && st.time < a.manifest.verifiedEnd) {
      const loading = candles(sc.id, "minutes", st.time, f.interval, undefined, 1024);
      firstMinutes.current = loading;
      // A step shares an in-flight read. If warming fails, the regular step can retry.
      void loading.catch(() => {
        if (firstMinutes.current === loading) firstMinutes.current = null;
      });
    }
    prefs()
      .then(setOptions)
      .catch((e) => notify(e.message));
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let mounted = true;
    evidence(a, f, cache.current)
      .then((b) => {
        if (mounted) setBars(b);
      })
      .catch((e) => notify(e.message));
    return () => {
      mounted = false;
    };
  }, [f.state.time, f.context, f.baseAt, f.interval, a.minutes]);
  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => setStepFrames(frames => frames.slice(1)), preview.holdMs / Number(speed));
    return () => window.clearTimeout(timer);
  }, [preview, speed]);
  function remember(p: Page) {
    cache.current.set(p.key, p);
    if (cache.current.size > 12)
      cache.current.delete(cache.current.keys().next().value!);
  }
  async function commit(v: Attempt, pages: Page[] = [], frames: ChartStepFrame[] = []) {
    const updated = await save(v, pages);
    if (!alive.current) return updated;
    pages.forEach(remember);
    ref.current = updated;
    setStepFrames(frames);
    onSave(updated);
    return updated;
  }
  async function perform(work: () => Promise<unknown>) {
    if (lock.current || preview) return;
    lock.current = true;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setPlaying(false);
      notify(e instanceof Error ? e.message : String(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function record(
    action: string,
    changes: Partial<Frame>,
    patch: Partial<Attempt> = {},
  ) {
    const old = ref.current;
    return commit({
      ...old,
      ...patch,
      events: [...old.events, { ...last(old), ...changes, action }],
    });
  }
  function pause() {
    setPlaying(false);
  }
  async function finalize(old: Attempt, frame: Frame, reason: string) {
    const state = settle(frame.state),
      status = state.fills.length
        ? "trade"
        : frame.state.status === "pending"
          ? "expired"
          : "skipped";
    let info = old.source;
    try {
      info = await source(old.manifest.scenario.id);
    } catch (error) {
      if (error instanceof RetryLaterError) throw error;
      notify("Source details are temporarily unavailable.");
    }
    return {
      ...old,
      status,
      source: info,
      finished: Date.now(),
      draft: undefined,
      events: [...old.events, { ...frame, state, action: reason }],
    } as Attempt;
  }
  async function step(n: number, playback = false) {
    await perform(async () => {
      let old = ref.current,
        frame = last(old),
        s = frame.state;
      if (old.status !== "active" || (old.draft && !live)) return;
      let end = old.mode === "Arcade" ? sc.end : old.manifest.verifiedEnd;
      if (
        old.mode === "Practice" &&
        s.time >= end &&
        !old.manifest.archiveEnd
      ) {
        const fresh = await manifest(sc.id);
        old = { ...old, manifest: fresh };
        end = fresh.verifiedEnd;
        if (end <= s.time)
          throw Error(
            "A temporary data gap paused practice. Resume after sync or finish at this close.",
          );
      }
      const until = Math.min(end, s.time + n * durations[frame.interval]);
      const keys = [...old.minutes],
        events = [...old.events],
        pages: Page[] = [];
      const startFrame = frame;
      const motion = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const longStep = n * durations[frame.interval] >= durations["4h"];
      const capture = playback && ((motion && longStep) || live || s.status === "pending");
      const elapsed: Bar[] = [];
      const warming = firstMinutes.current;
      firstMinutes.current = null;
      if (warming) prefetch.current = await warming;
      const lastKey = keys.at(-1);
      if (!prefetch.current && lastKey)
        prefetch.current = cache.current.get(lastKey) || (await chunk(lastKey));
      let reachedExit = false;
      while (s.time < until) {
        let page = prefetch.current;
        if (!page || !page.bars.length || s.time < page.bars[0].t || s.time >= page.next) {
          page = await candles(
            sc.id,
            "minutes",
            s.time,
            frame.interval,
            undefined,
            1024,
          );
          if (!page.bars.length) throw Error("Missing execution minutes.");
          prefetch.current = page;
        }
        if (!keys.includes(page.key)) {
          keys.push(page.key);
          pages.push(page);
        }
        const start = (s.time - page.bars[0].t) / 60;
        for (let i = start; i < page.bars.length && s.time < until; i++) {
          const before = s;
          s = minute(s, page.bars[i]);
          if (
            s.fills.length !== before.fills.length ||
            s.status !== before.status
          ) {
            events.push({
              ...frame,
              state: s,
              action:
                s.fills.at(-1)?.kind === "target"
                  ? "Target filled"
                  : s.status === "cancelled"
                    ? "Entry cancelled"
                    : "Order filled",
            });
          }
          reachedExit = s.status === "closed" || (!playback && s.fills.length > before.fills.length &&
            s.fills.slice(before.fills.length).some(fill => fill.kind === "target" || fill.kind === "stop"));
          if (reachedExit) break;
        }
        if (capture) {
          const consumed = (s.time - page.bars[0].t) / 60;
          elapsed.push(...page.bars.slice(start, consumed));
        }
        if (reachedExit) break;
        if (s.time < until)
          await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const changes = events.slice(old.events.length).map(event => event.state);
      frame = {
        ...frame,
        state: s,
        action: "Advance " + n + " × " + frame.interval,
      };
      events.push(frame);
      let updated: Attempt = {
        ...old,
        draft: undefined,
        minutes: keys,
        events,
      };
      if (
        s.status === "closed" ||
        (s.time === end && (old.mode === "Arcade" || old.manifest.archiveEnd))
      ) {
        pause();
        if (s.status === "closed") setResultDismissed(true);
        updated = await finalize(
          updated,
          frame,
          s.status === "closed"
            ? "Position closed"
            : old.mode === "Arcade"
              ? "Time budget reached"
              : "Archive end",
        );
      }
      if (
        old.mode === "Practice" &&
        s.time === end &&
        updated.status === "active"
      ) {
        pause();
        notify(
          "Continuous minute coverage ends here. Resume after sync or finish at this close.",
        );
      }
      let frames: ChartStepFrame[] = [];
      const exits = s.fills.slice(startFrame.state.fills.length);
      const hasExit = exits.some(fill => fill.kind === "target" || fill.kind === "stop");
      if (elapsed.length && ((motion && longStep) || hasExit)) {
        // Read the exact starting interval and cursor even after a fast interval switch.
        const history = await evidence(old, startFrame, cache.current).catch(() => null);
        if (history) frames = chartStep(history, elapsed, frame.interval, startFrame.state, changes, !motion);
      }
      await commit(updated, pages, frames);
    });
  }
  async function watchStep() {
    await perform(async () => {
      let cursor = observation?.cursor ?? f.state.time;
      let chart = observation?.bars ?? await evidence(a, f, cache.current);
      const until = Math.min(cursor + durations[f.interval], a.manifest.verifiedEnd);
      let price = observation?.price ?? f.state.price;
      while (cursor < until) {
        let page = prefetch.current;
        if (!page || !page.bars.length || cursor < page.bars[0].t || cursor >= page.next) {
          page = await candles(sc.id, "minutes", cursor, f.interval, undefined, 1024);
          prefetch.current = page;
        }
        const minutes = page.bars.filter(b => b.t >= cursor && b.t < until);
        if (minutes[0]?.t !== cursor) throw Error("Verified minutes are unavailable.");
        const tail = minutes[minutes.length - 1];
        cursor = tail.t + 60;
        price = tail.c;
        chart = appendMinutes(chart, minutes, f.interval, cursor);
      }
      if (!alive.current) return;
      setObservation({cursor, price, bars: chart});
      if (cursor >= a.manifest.verifiedEnd) pause();
    });
  }
  useEffect(() => {
    if (!playing || busy) return;
    const timer = setTimeout(
      () => {
        if (replay) {
          if (index < a.events.length - 1) setIndex(index + 1);
          else pause();
        } else if (finished) void watchStep();
        else void step(1, true);
      },
      1000 / Number(speed),
    );
    return () => clearTimeout(timer);
  }, [playing, busy, index, a.revision, speed, replay, observation]);
  async function changeInterval(iv: string) {
    pause();
    await perform(async () => {
      const old = ref.current,
        frame = last(old),
        p = await candles(sc.id, "history", frame.state.time, iv);
      olderEnd.current = "";
      await commit(
        {
          ...old,
          events: [
            ...old.events,
            {
              ...frame,
              interval: iv,
              baseAt: frame.state.time,
              context: [p.key],
              action: "Interval " + iv,
            },
          ],
        },
        [p],
      );
    });
  }
  function older() {
    if (readonly || !bars.length || lock.current || bars.length >= 4096) return;
    const before = bars[0].t,
      k = f.interval + before;
    if (olderEnd.current === k) return;
    olderEnd.current = k;
    void perform(async () => {
      const p = await candles(
        sc.id,
        "history",
        f.baseAt,
        f.interval,
        before,
        256,
      );
      if (!p.bars.length) return;
      const old = ref.current,
        fr = last(old);
      await commit(
        {
          ...old,
          events: [
            ...old.events,
            {
              ...fr,
              context: [p.key, ...fr.context],
              action: "Load older candles",
            },
          ],
        },
        [p],
      );
    });
  }
  function original(side: number): Setup {
    return {
      market: true,
      entry: st.price,
      stop: st.price * (1 - side * 0.01),
      targets: [{ price: st.price * (1 + side * 0.02), share: 100 }],
      manualTarget: false,
      tag: "",
    };
  }
  function edit(plan: Setup) {
    pause();
    void perform(() => commit({ ...ref.current, draft: plan }));
  }
  function startSetup() {
    pause();
    setPanel("setup");
    setTool("browse");
    if (!draft && st.status === "pending") edit(structuredClone(st.setup!));
  }
  function adjust(name: string, p: number) {
    if (!Number.isFinite(p) || p <= 0) return;
    if (draft) {
      const plan = structuredClone(draft);
      if (name === "Entry") {
        plan.entry = p;
        plan.market = false;
      } else if (name === "Stop") plan.stop = p;
      else {
        plan.targets[Number(name.slice(3)) - 1].price = p;
        plan.manualTarget = true;
      }
      if ((name === "Entry" || name === "Stop") && usesDefaultTarget(draft))
        plan.targets[0].price = plan.entry + 2 * (plan.entry - plan.stop);
      edit(plan);
    } else if (live) {
      if (name === "Stop")
        act(
          p === st.entry
            ? "Move to entry"
            : st.side * (p - st.stop) < 0
              ? "Widen stop"
              : "Tighten stop",
          () => moveStop(st, p),
        );
      else {
        const id = Number(name.slice(3));
        act("Edit targets", () =>
          setTargets(
            st,
            targets.map((t) => ({
              id: t.id,
              price: id === t.id ? p : t.price,
              share: (100 * t.qty) / st.remaining,
            })),
          ),
        );
      }
    }
  }
  function splitTarget(id: number) {
    const parent = targets.find((t) => t.id === id);
    if (!parent || !nextId || !live || readonly) return;
    const edge =
      st.side === 1
        ? Math.max(...targets.map((t) => t.price))
        : Math.min(...targets.map((t) => t.price));
    const parts = targets.map((t) => ({
      id: t.id,
      price: t.price,
      share: (100 * t.qty) / st.remaining / (t.id === id ? 2 : 1),
    }));
    parts.push({
      id: nextId,
      price: edge + st.side * st.initialRisk,
      share: (50 * parent.qty) / st.remaining,
    });
    act("Add TP " + nextId, () => setTargets(st, parts));
  }
  function cancelTarget(id: number) {
    const kept = targets.filter((t) => t.id !== id);
    const total = kept.reduce((sum, t) => sum + t.qty, 0);
    act("Cancel TP " + id, () =>
      setTargets(
        st,
        kept.map((t) => ({
          id: t.id,
          price: t.price,
          share: (100 * t.qty) / total,
        })),
      ),
    );
  }
  function restoreTarget() {
    if (!nextId) return;
    const edge =
      st.side === 1
        ? Math.max(st.price, st.entry)
        : Math.min(st.price, st.entry);
    act("Add TP " + nextId, () =>
      setTargets(st, [
        { id: nextId, price: edge + st.side * st.initialRisk, share: 100 },
      ]),
    );
  }
  function deleteDrawing(index: number) {
    if (readonly) return;
    pause();
    void perform(() =>
      record("Remove drawing", {
        drawings: f.drawings.filter((_, i) => i !== index),
      }),
    );
  }
  function allocateTarget(id: number, percent: number) {
    const parent = targets.find((t) => t.id === id)!;
    act("Edit target allocation", () =>
      setTargets(
        st,
        targets.map((t) => ({
          id: t.id,
          price: t.price,
          share:
            t.id === id
              ? percent
              : ((100 - percent) * t.qty) / (st.remaining - parent.qty),
        })),
      ),
    );
  }
  function act(label: string, calc: () => State) {
    pause();
    void perform(async () => {
      const state = calc(),
        old = ref.current,
        frame = { ...last(old), state, action: label };
      let v: Attempt = {
        ...old,
        draft: undefined,
        events: [...old.events, frame],
      };
      if (state.status === "closed")
        v = await finalize(v, frame, "Position closed");
      await commit(v);
      setTool("browse");
      setPanel(null);
    });
  }
  function chooseTool(name: string) {
    setDrawTools(false);
    pause();
    setFirst(null);
    setPanel(null);
    setTool(name);
  }
  function editDrawing(i: number, j: number, p: number, t: number) {
    pause();
    if (readonly || !Number.isFinite(p) || p <= 0) return;
    const drawings = f.drawings.map((d, k) =>
      k === i
        ? { ...d, points: d.points.map((pt, h) => (h === j ? { t, p } : pt)) }
        : d,
    );
    void perform(() => record("Edit drawing", { drawings }));
  }
  function tap(p: number, t: number) {
    if (tool === "entry" || tool === "stop") {
      adjust(tool === "entry" ? "Entry" : "Stop", p);
      setTool(tool === "entry" ? "stop" : "browse");
      if (tool === "stop") setPanel("setup");
      return;
    }
    const kind = tool as Drawing["kind"];
    if (kind !== "level" && !first) {
      setFirst({ t, p });
      return;
    }
    const drawing: Drawing = {
      kind,
      points: first ? [first, { t, p }] : [{ t, p }],
    };
    void perform(() =>
      record("Draw " + kind, { drawings: [...f.drawings, drawing] }),
    );
    setFirst(null);
    setTool("browse");
  }
  function updatePrefs(v: Prefs) {
    if (
      !Number.isInteger(v.ema) ||
      !Number.isInteger(v.rsi) ||
      v.ema < 2 ||
      v.rsi < 2 ||
      v.ema > 200 ||
      v.rsi > 200
    ) {
      notify("Indicator periods must be integers from 2 to 200.");
      return;
    }
    setPrefs(v)
      .then(() => setOptions(v))
      .catch((e) => notify(e.message));
  }
  const end = () =>
    perform(async () => {
      await commit(
        await finalize(ref.current, last(ref.current), "Finished by user"),
      );
      setPanel(null);
      setConfirmEnd(false);
      pause();
    });
  const arcade = a.mode === "Arcade";
  const remainingTime = Math.max(0, (arcade ? sc.end : a.manifest.verifiedEnd) - st.time);
  function stepSpan(n: number) {
    // At a temporary Practice boundary the next click checks for new coverage.
    const desired = n * durations[f.interval];
    const refreshAtBoundary = !arcade && !remainingTime && !a.manifest.archiveEnd;
    return timeSpan(refreshAtBoundary ? desired : Math.min(desired, remainingTime), true);
  }
  const canChooseSide = !readonly && !draft && st.status !== "pending" &&
    panel !== "setup" && (!live || quickEntry > 0);
  // A first-time visitor only sees the chart, the quick order and the step
  // control until a position opens; planning and charting tools follow later.
  const simple = guided && !live && !draft && st.status !== "pending" && !preview;
  const dismissCoach = () => {
    localStorage.setItem("orunara.coach", "1");
    setCoach(false);
  };
  const entryControls = canChooseSide && (
    <div className="quick-order">
      <small title="Stop 1% below or above entry · Target 2× your risk">SL 1% · TP 2R</small>
      {[1, -1].map(side => (
        <Btn key={side}
          className={side === 1 ? "buy" : "sell"}
          aria-pressed={live && st.side === side}
          disabled={busy || (live && st.side === side)}
          onClick={() => {
            if (live) correctEntry(side);
            else act(side === 1 ? "Open long" : "Open short", () => place(st, original(side)));
          }}
        >
          {side === 1 ? "Long" : "Short"}
        </Btn>
      ))}
      {live && <Btn disabled={busy} onClick={() => correctEntry()}>Undo</Btn>}
    </div>
  );
  const editor = panel === "setup" && !readonly;
  return (
    <main className="workspace">
      <header className="workhead">
        <div>
          {(replay || finished) && <div className="eyebrow">{replay ? "READ-ONLY REPLAY" : "SESSION RESULT"}</div>}
          <h1>
            {finished && a.source ? a.source.symbol : "Chart workspace"}
            <span className="slash">/</span>
            <small>Crypto spot · {sc.style}</small>
          </h1>
          {!replay && !finished && (
            <p className="scenario-window">
              {arcade ? (
                <>
                  {st.time === sc.anchor ? "Trade the next " : "Trading window · "}
                  <strong>{timeSpan(sc.end - sc.anchor)}</strong>
                  {st.time > sc.anchor && <span> · {timeSpan(remainingTime, true)} left</span>}
                </>
              ) : (
                <>Open-ended practice<span> · {timeSpan(remainingTime, true)} of verified data ahead</span></>
              )}
            </p>
          )}
        </div>
        <div className="clock">
          <Clock3 size={16} />
          {utc(observation?.cursor ?? st.time)}
        </div>
      </header>
      {simple && coach && (
        <aside className="coach" role="note" aria-label="How a session works">
          <h2>How a session works</h2>
          <ol>
            <li><strong>Read the chart.</strong> This market already happened — the outcome is fixed, you're seeing it frozen.</li>
            <li><strong>Open a trade.</strong> Long or Short places a 1% stop and a 2R target for you.</li>
            <li><strong>Step forward.</strong> Advance bar by bar and watch what really happened.</li>
          </ol>
          <div className="row">
            <Btn primary onClick={dismissCoach}>Got it</Btn>
          </div>
        </aside>
      )}
      <section className="terminal">
        <div className="chartbar">
          <div className="intervals" aria-label="Chart interval">
            {Object.keys(durations).map((iv) => (
              <button
                key={iv}
                aria-pressed={f.interval === iv}
                disabled={readonly || busy}
                onClick={() => changeInterval(iv)}
              >
                {iv}
              </button>
            ))}
          </div>
          {!simple && (
            <Btn
              aria-label="Indicator settings"
              onClick={() => {
                pause();
                setPanel(panel === "indicators" ? null : "indicators");
              }}
            >
              <SlidersHorizontal size={16} />
              <span className="wide">Indicators</span>
            </Btn>
          )}
        </div>
        <div className="chartrow">
          {!simple && <button className="draw-toggle" aria-expanded={drawTools} onClick={() => setDrawTools(!drawTools)}>Draw</button>}
          <aside className={"rail" + (drawTools ? " expanded" : "")} aria-label="Drawing tools">
            {(
              [
                ["browse", "Browse", MousePointer2],
                ["level", "Horizontal level", Minus],
                ["trend", "Trend line", Slash],
                ["rr", "Risk/reward drawing", ScanLine],
              ] as const
            ).map(([k, label, Icon]) => (
              <button
                key={k}
                disabled={readonly}
                aria-label={label}
                title={label}
                aria-pressed={tool === k}
                onClick={() => chooseTool(k)}
              >
                <Icon size={18} />
              </button>
            ))}
            <button
              aria-label="Remove last drawing"
              disabled={readonly || !f.drawings.length}
              onClick={() =>
                perform(() =>
                  record("Remove drawing", {
                    drawings: f.drawings.slice(0, -1),
                  }),
                )
              }
            >
              <Undo2 size={17} />
            </button>
          </aside>
          <div className="plotwrap">
            <div className="quote">
              <span className="eyebrow">
                {sc.origin === "real" ? "HISTORICAL" : "SYNTHETIC"} ·{" "}
                {f.interval}
              </span>
              <strong>{((observation?.price ?? st.price) * m).toFixed(3)}</strong>
              <span className={((observation?.price ?? st.price)*m >= 100 ? "market-gain" : "market-loss") + " quote-change"} title="Change since scenario open">
                {(observation?.price ?? st.price)*m >= 100 ? "+" : ""}{((observation?.price ?? st.price)*m-100).toFixed(2)}%
              </span>
              {options.showEMA && <small>EMA {options.ema}</small>}
              {options.showRSI && <small>RSI {options.rsi}</small>}
              {bars.length <
                Math.max(
                  options.showEMA ? options.ema : 0,
                  options.showRSI ? options.rsi : 0,
                ) && <small>Indicator warming up</small>}
            </div>
            <Chart
              bars={observation?.bars ?? preview?.bars ?? bars}
              advancing={!!preview}
              exit={preview?.exit}
              multiple={m}
              interval={f.interval}
              prefs={options}
              state={st}
              levels={levels}
              drawings={f.drawings}
              tool={readonly ? "browse" : tool}
              nextTarget={live && !readonly ? nextId : undefined}
              onCancelTarget={live && !readonly ? cancelTarget : undefined}
              onDeleteDrawing={deleteDrawing}
              onSplit={splitTarget}
              onTap={tap}
              onDrag={adjust}
              onOlder={older}
              onEdit={pause}
              readonly={readonly}
              onDrawing={editDrawing}
            />
            {tool !== "browse" && !readonly && (
              <div className="hint">
                {tool === "entry"
                  ? "Tap an entry level"
                  : tool === "stop"
                    ? "Tap the protective stop"
                    : first
                      ? "Tap the second point"
                      : "Tap the chart to place " + tool}
                <button
                  aria-label="Cancel drawing"
                  onClick={() => chooseTool("browse")}
                >
                  <X size={14} />
                </button>
              </div>
            )}
          </div>
          {(editor || panel === "indicators") && (
            <aside className="sheet">
              <div className="sheethead">
                <h2>{editor ? "Setup editor" : "Indicators"}</h2>
                <button
                  aria-label="Dismiss panel"
                  onClick={() => setPanel(null)}
                >
                  <X size={18} />
                </button>
              </div>
              {panel === "indicators" ? (
                <>
                  {(["showEMA", "showRSI", "volume"] as const).map((k, i) => (
                    <label className="check" key={k}>
                      <input
                        type="checkbox"
                        checked={options[k]}
                        onChange={(e) =>
                          updatePrefs({ ...options, [k]: e.target.checked })
                        }
                      />
                      {
                        [
                          "Exponential moving average",
                          "Relative strength index",
                          "Volume",
                        ][i]
                      }
                    </label>
                  ))}
                  <Numeric
                    label="EMA period"
                    value={options.ema}
                    step={1}
                    onChange={(v) => updatePrefs({ ...options, ema: v })}
                  />
                  <Numeric
                    label="RSI period"
                    value={options.rsi}
                    step={1}
                    onChange={(v) => updatePrefs({ ...options, rsi: v })}
                  />
                </>
              ) : !draft ? (
                <div className="order-side">
                  <span>Plan a position</span>
                  {[1, -1].map((side) => (
                    <Btn key={side} onClick={() => edit(original(side))}>
                      {side === 1 ? "Plan long" : "Plan short"}
                    </Btn>
                  ))}
                </div>
              ) : (
                <>
                  <Select
                    label="Entry method"
                    options={["Current price", "Selected level"]}
                    value={draft.market ? "Current price" : "Selected level"}
                    onChange={(v) =>
                      edit({
                        ...draft,
                        market: v === "Current price",
                        entry: v === "Current price" ? st.price : draft.entry,
                      })
                    }
                  />
                  <div className="twocol">
                    <Numeric
                      label="Entry level"
                      value={draft.entry * m}
                      step={0.01}
                      onChange={(v) => adjust("Entry", v / m)}
                    />
                    <Numeric
                      label="Stop level"
                      value={draft.stop * m}
                      step={0.01}
                      onChange={(v) => adjust("Stop", v / m)}
                    />
                  </div>
                  <Btn
                    onClick={() => {
                      setPanel(null);
                      if (draft.market) {
                        setTool("stop");
                      } else setTool("entry");
                    }}
                  >
                    <MousePointer2 size={15} />
                    Place on chart
                  </Btn>
                  {draft.targets.map((t, i) => (
                    <div className="twocol" key={i}>
                      <Numeric
                        label={"Target " + (i + 1)}
                        value={t.price * m}
                        step={0.01}
                        onChange={(v) => adjust("TP " + (i + 1), v / m)}
                      />
                      <Numeric
                        label={"Allocation " + (i + 1) + " (%)"}
                        value={t.share}
                        step={1}
                        onChange={(v) =>
                          edit({
                            ...draft,
                            targets: draft.targets.map((x, j) =>
                              i === j ? { ...x, share: v } : x,
                            ),
                          })
                        }
                      />
                    </div>
                  ))}
                  <div className="row">
                    {draft.targets.length < 3 && (
                      <Btn
                        onClick={() => {
                          const n = draft.targets.length + 1,
                            share = Math.floor(100 / n);
                          edit({
                            ...draft,
                            targets: [
                              ...draft.targets,
                              {
                                price:
                                  draft.targets.at(-1)!.price +
                                  (draft.entry - draft.stop),
                                share,
                              },
                            ].map((x, i) => ({
                              ...x,
                              share:
                                i === n - 1 ? 100 - (n - 1) * share : share,
                            })),
                          });
                        }}
                      >
                        <Plus size={14} />
                        Add target
                      </Btn>
                    )}
                    {draft.targets.length > 1 && (
                      <Btn
                        aria-label="Remove last target"
                        onClick={() =>
                          edit({
                            ...draft,
                            targets: draft.targets
                              .slice(0, -1)
                              .map((x, _, arr) => ({
                                ...x,
                                share: 100 / arr.length,
                              })),
                          })
                        }
                      >
                        <Minus size={14} />
                      </Btn>
                    )}
                  </div>
                  <Select
                    label="Setup tag"
                    options={[
                      "None",
                      "Breakout",
                      "Retest",
                      "Reversal",
                      "Trend following",
                    ]}
                    value={draft.tag || "None"}
                    onChange={(v) =>
                      edit({ ...draft, tag: v === "None" ? "" : v })
                    }
                  />
                  <Btn
                    primary
                    disabled={busy}
                    onClick={() => act("Confirm setup", () => place(st, draft))}
                  >
                    Confirm {draft.stop < draft.entry ? "long" : "short"} setup
                  </Btn>
                  <Btn
                    onClick={() => {
                      void perform(async () => {
                        await commit({ ...ref.current, draft: undefined });
                        setPanel(null);
                        setTool("browse");
                      });
                    }}
                  >
                    Discard draft
                  </Btn>
                </>
              )}
            </aside>
          )}
        </div>
        <div className="transport">
          {replay ? (
            <>
              <Btn onClick={() => setPlaying(!playing)}>
                {playing ? <Pause /> : <Play />}
                {playing ? "Pause" : "Play"}
              </Btn>
              <input
                aria-label="Replay decision"
                type="range"
                min={0}
                max={a.events.length - 1}
                value={index}
                onChange={(e) => {
                  pause();
                  setIndex(+e.target.value);
                }}
              />
              <Btn
                aria-label="Next decision"
                disabled={index === a.events.length - 1}
                onClick={() => setIndex(index + 1)}
              >
                <StepForward />
              </Btn>
              <span>
                {index + 1}/{a.events.length}
              </span>
              {a.status === "trade" && <Btn onClick={() => {pause(); setResultDismissed(false);}}>Trade card</Btn>}
            </>
          ) : preview?.exit && preview.state.status === "closed" ? (
            <Btn onClick={() => {setStepFrames([]); setResultDismissed(false);}}>Show trade card</Btn>
          ) : !finished ? (
            <>
              <Btn
                disabled={busy || !!draft || panel === "setup"}
                primary
                aria-label={playing ? "Pause playback" : "Play market"}
                onClick={() => setPlaying(!playing)}
              >
                {playing ? <Pause size={16} /> : <Play size={16} />} {playing ? "Pause" : "Play"}
              </Btn>
              <select
                aria-label="Playback speed"
                value={speed}
                onChange={(e) => setSpeed(e.target.value)}
              >
                {["1", "3", "10"].map((s) => (
                  <option value={s} key={s}>
                    {s}×
                  </option>
                ))}
              </select>
              <Btn
                disabled={busy || !!draft || panel === "setup"}
                aria-label="Step 1 bar"
                aria-description={"Advance up to " + stepSpan(1)}
                onClick={() => step(1)}
              >
                <StepForward size={16} />
                Step 1 bar <small className="step-span">{stepSpan(1)}</small>
              </Btn>
              {!simple && (
                <Btn
                  disabled={busy || !!draft || panel === "setup"}
                  aria-label="+5"
                  aria-description={"Advance up to " + stepSpan(5)}
                  onClick={() => step(5)}
                >
                  <ChevronsRight size={16} />
                  +5 <small className="step-span">{stepSpan(5)}</small>
                </Btn>
              )}
              <span className="spacer" />
              <div className="inline-entry">{entryControls}</div>
              {live && <small className="position-strip">{st.side === 1 ? "Long" : "Short"} · {signed(realized(st) + floating(st))}</small>}
              {live && !targets.length && nextId && (
                <Btn onClick={restoreTarget} disabled={busy}>
                  Add TP {nextId}
                </Btn>
              )}
              {!live && !simple && (
                <Btn onClick={startSetup} disabled={busy}>
                  {draft
                    ? "Edit draft"
                    : st.status === "pending"
                      ? "Edit order"
                      : "Order details"}
                </Btn>
              )}
              <Btn
                disabled={busy}
                onClick={() => {
                  pause();
                  setConfirmEnd(true);
                }}
              >
                End session
              </Btn>
            </>
          ) : (
            <>
              {a.status === "trade" && <>
                <strong role="status">{st.fills.at(-1)?.kind === "target" ? "Target reached" : st.fills.at(-1)?.kind === "stop" ? "Stop reached" : "Position closed"} · {signed(realized(st))}</strong>
                {(observation?.cursor ?? st.time) < a.manifest.verifiedEnd && <>
                  <Btn primary onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Continue watching"}</Btn>
                  <select aria-label="Playback speed" value={speed} onChange={e => setSpeed(e.target.value)}>{["1","3","10"].map(v => <option value={v} key={v}>{v}×</option>)}</select>
                </>}
              </>}
              <Btn disabled={openingNext} onClick={next}>
                {openingNext ? "Opening…" : "Next scenario"} <ArrowRight size={16} />
              </Btn>
              <Btn onClick={() => {pause(); setResultDismissed(false);}}>
                Session summary
              </Btn>
              <Btn onClick={() => openReplay()}>View replay</Btn>
              <Btn onClick={leave}>End session</Btn>
            </>
          )}
        </div>
      </section>
      {finished && !resultDismissed && (
        <ResultDialog
          attempt={a}
          review={() => setResultDismissed(true)}
          next={() => { setResultDismissed(true); next(); }}
          replay={replay ? undefined : () => openReplay(true)}
        />
      )}
      {confirmEnd && (
        <div className="confirmation" role="alert">
          <span>
            {live
              ? "Finish and close the remaining position at this price?"
              : "Finish this attempt at the current cursor?"}
          </span>
          <Btn onClick={() => setConfirmEnd(false)}>Keep playing</Btn>
          <Btn primary onClick={end}>
            Finish now
          </Btn>
        </div>
      )}
      <section className="ledger">
        <div className="ledgerhead">
          <h2>
            <Layers size={17} />
            {replay ? "Decision record" : "Position"}
          </h2>
          <span className="state">
            {draft && !readonly ? "Draft" : st.status}
          </span>
        </div>
        <div className="side-entry">{entryControls}
          {quickEntry > 0 && !readonly && <p>Switch direction or undo before the next candle advances.</p>}
        </div>
        {replay && (
          <p>
            {f.action} · {utc(observation?.cursor ?? st.time)}
          </p>
        )}
        {st.initialRisk > 0 ? (
          <>
            <div className="numbers">
              {[
                ["Direction", st.side === 1 ? "Long" : "Short"],
                ["Remaining", st.remaining.toFixed(3)],
                ["Realized net R", signed(realized(st))],
                ["Floating R", signed(floating(st))],
                ["Paid fees", st.fees.toFixed(5)],
                [
                  "Stop risk (R)",
                  (
                    (st.side * (st.entry - st.stop) * st.remaining) /
                    st.initialRisk
                  ).toFixed(2),
                ],
              ].map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <strong>{v}</strong>
                </div>
              ))}
            </div>
            {live && !readonly && (
              <div className="manage" onFocusCapture={pause}>
                <details className="precision">
                  <summary>Position details</summary>
                  <div className="manage">
                    <Numeric
                      label="Protective stop"
                      value={st.stop * m}
                      step={0.01}
                      onChange={(v) => adjust("Stop", v / m)}
                    />
                    {targets.map((t) => (
                      <Numeric
                        key={t.id}
                        label={"Outstanding TP " + t.id}
                        value={t.price * m}
                        step={0.01}
                        onChange={(v) => adjust("TP " + t.id, v / m)}
                      />
                    ))}
                    {targets.length > 1 &&
                      targets.map((t) => (
                        <Numeric
                          key={t.id}
                          label={"TP " + t.id + " share (%)"}
                          value={(100 * t.qty) / st.remaining}
                          step={1}
                          onChange={(v) => allocateTarget(t.id, v)}
                        />
                      ))}
                  </div>
                </details>
                <Btn
                  disabled={st.side * (st.price - st.entry) <= 0}
                  onClick={() => adjust("Stop", st.entry)}
                >
                  Move to entry
                </Btn>
                <Btn
                  onClick={() =>
                    act("Manual partial close", () => close(st, 0.5))
                  }
                >
                  Close 50%
                </Btn>
                <Btn onClick={() => act("Manual full close", () => close(st))}>
                  Close position
                </Btn>
              </div>
            )}
            <details open={finished}>
              <summary>Fills ({st.fills.length})</summary>
              {st.fills.map((fl, i) => (
                <div className="fill" key={i}>
                  <span>{utc(fl.time)}</span>
                  <b>{fl.kind}</b>
                  <span>
                    {fl.qty.toFixed(3)} @ {(fl.price * m).toFixed(3)}
                  </span>
                </div>
              ))}
            </details>
          </>
        ) : (
          <p>
            {st.status === "pending"
              ? "Pending " +
                st.order +
                " at " +
                (st.setup!.entry * m).toFixed(3)
              : "No filled position."}
            {st.status === "pending" && !readonly && (
              <Btn
                onClick={() => act("Cancel pending order", () => cancel(st))}
              >
                Cancel order
              </Btn>
            )}
          </p>
        )}
        {f.drawings.length > 0 && (
          <details>
            <summary>Drawings ({f.drawings.length})</summary>
            {f.drawings.map((d, i) => (
              <div className="manage" key={i}>
                <span>{d.kind}</span>
                {!readonly && (
                  <Btn
                    aria-label={"Delete drawing " + (i + 1)}
                    onClick={() => deleteDrawing(i)}
                  >
                    Delete
                  </Btn>
                )}
                {d.points.map((pt, j) =>
                  readonly ? (
                    <small key={j}>
                      {utc(pt.t)} · {(pt.p * m).toFixed(3)}
                    </small>
                  ) : (
                    <Numeric
                      key={j}
                      label={`Drawing ${i + 1} point ${j + 1}`}
                      value={pt.p * m}
                      step={0.01}
                      onChange={(v) => editDrawing(i, j, v / m, pt.t)}
                    />
                  ),
                )}
              </div>
            ))}
          </details>
        )}
        {st.notes.map((s, i) => (
          <p key={i}>{s}</p>
        ))}
        {finished && a.source && (
          <p className="source">
            {a.source.symbol} ·{" "}
            {new Date(sc.anchor * 1000).toISOString().slice(0, 10)} ·{" "}
            {sc.origin === "real" ? "Historical market" : "Synthetic scenario"}
          </p>
        )}
        {finished && !replay && <p>{last(a).action}</p>}
      </section>
      <footer className="attribution">
        <span>
          Modeled fee 0.05% per fill ·{" "}
          {sc.origin === "real" ? "Historical market" : "Deterministic synthetic data"}
        </span>
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
          TradingView Lightweight Charts™ · Copyright (с) 2025 TradingView,
          Inc.
        </a>
      </footer>
    </main>
  );
}
