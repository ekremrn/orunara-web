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
import { Chart, type Level } from "./Chart";
import { candles, manifest, source, type Page } from "./api";
import {
  cancel,
  close,
  durations,
  floating,
  minute,
  moveStop,
  place,
  realized,
  setTargets,
  settle,
  type Bar,
  type Setup,
  type State,
} from "./engine";
import { evidence, utc } from "./data";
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
  replay?: boolean;
  openReplay: () => void;
  notify: (s: string) => void;
};
export function Workspace({
  attempt,
  onSave,
  next,
  replay = false,
  openReplay,
  notify,
}: Props) {
  const ref = useRef(attempt);
  ref.current = attempt;
  const [index, setIndex] = useState(0),
    [bars, setBars] = useState<Bar[]>([]),
    [options, setOptions] = useState<Prefs>(defaults),
    [panel, setPanel] = useState<"setup" | "indicators" | null>(null),
    [tool, setTool] = useState("browse"),
    [first, setFirst] = useState<{ t: number; p: number } | null>(null);
  const [playing, setPlaying] = useState(false),
    [speed, setSpeed] = useState("1"),
    [busy, setBusy] = useState(false),
    [confirmEnd, setConfirmEnd] = useState(false);
  const lock = useRef(false),
    alive = useRef(true),
    cache = useRef(new Map<string, Page>()),
    prefetch = useRef<Page | null>(null),
    olderEnd = useRef("");
  const a = attempt,
    sc = a.manifest.scenario,
    f = replay ? a.events[Math.min(index, a.events.length - 1)] : last(a),
    st = f.state,
    m = 100 / (Number(sc.priceE8) / 1e8),
    finished = a.status !== "active",
    readonly = replay || finished,
    live = st.status === "open" || st.status === "partial";
  const draft = a.draft,
    levels: Level[] = [];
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
      ...(shownDraft || st.status === "pending"
        ? plan.targets
        : st.targets
      ).map((t, i) => ({
        name: "TP " + (i + 1),
        p: t.price,
        color: "#54dca8",
        editable: !readonly && (!!shownDraft || live),
      })),
    );
  }
  useEffect(() => {
    alive.current = true;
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
  }, [f, a.minutes]);
  function remember(p: Page) {
    cache.current.set(p.key, p);
    if (cache.current.size > 12)
      cache.current.delete(cache.current.keys().next().value!);
  }
  async function commit(v: Attempt, pages: Page[] = []) {
    const updated = await save(v, pages);
    pages.forEach(remember);
    ref.current = updated;
    onSave(updated);
    return updated;
  }
  async function perform(work: () => Promise<unknown>) {
    if (lock.current) return;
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
    } catch {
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
  async function step(n: number) {
    await perform(async () => {
      let old = ref.current,
        frame = last(old),
        s = frame.state;
      if (old.status !== "active") return;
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
      const lastKey = keys.at(-1);
      if (!prefetch.current && lastKey)
        prefetch.current = cache.current.get(lastKey) || (await chunk(lastKey));
      while (s.time < until) {
        let page = prefetch.current;
        if (!page || s.time < page.bars[0].t || s.time >= page.next) {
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
          if (s.status === "closed") break;
        }
        if (s.status === "closed") break;
        if (s.time < until)
          await new Promise((resolve) => setTimeout(resolve, 0));
      }
      frame = {
        ...frame,
        state: s,
        action: "Advance " + n + " × " + frame.interval,
      };
      events.push(frame);
      let updated = { ...old, minutes: keys, events };
      if (
        s.status === "closed" ||
        (s.time === end && (old.mode === "Arcade" || old.manifest.archiveEnd))
      ) {
        pause();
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
      await commit(updated, pages);
    });
  }
  useEffect(() => {
    if (!playing || busy) return;
    const timer = setTimeout(
      () => {
        if (replay) {
          if (index < a.events.length - 1) setIndex(index + 1);
          else pause();
        } else void step(1);
      },
      1000 / Number(speed),
    );
    return () => clearTimeout(timer);
  }, [playing, busy, index, a.revision, speed, replay]);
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
  function original(): Setup {
    return {
      market: true,
      entry: st.price,
      stop: st.price * 0.99,
      targets: [{ price: st.price * 1.02, share: 100 }],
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
    if (!draft) {
      edit(st.status === "pending" ? structuredClone(st.setup!) : original());
    }
  }
  function adjust(name: string, p: number) {
    if (!Number.isFinite(p) || p <= 0) return;
    if (draft) {
      const plan = structuredClone(draft);
      if (name === "Entry") plan.entry = p;
      else if (name === "Stop") plan.stop = p;
      else plan.targets[Number(name.slice(3)) - 1].price = p;
      if ((name === "Entry" || name === "Stop") && plan.targets.length === 1)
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
        const ix = Number(name.slice(3)) - 1;
        act("Edit targets", () =>
          setTargets(
            st,
            st.targets.map((t, i) => ({
              price: ix === i ? p : t.price,
              share: (100 * t.qty) / st.remaining,
            })),
          ),
        );
      }
    }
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
  const editor = panel === "setup" && !readonly;
  return (
    <main className="workspace">
      <header className="workhead">
        <div>
          <div className="eyebrow">
            {replay
              ? "READ-ONLY REPLAY"
              : finished
                ? "SESSION RESULT"
                : "CHART WORKSPACE"}
          </div>
          <h1>
            {a.mode}
            <span className="slash">/</span>
            <small>Crypto spot</small>
          </h1>
        </div>
        <div className="clock">
          <Clock3 size={16} />
          {utc(st.time)}
        </div>
      </header>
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
        </div>
        <div className="chartrow">
          <aside className="rail" aria-label="Drawing tools">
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
              <strong>{(st.price * m).toFixed(3)}</strong>
              {options.showEMA && <small>EMA {options.ema}</small>}
              {options.showRSI && <small>RSI {options.rsi}</small>}
              {bars.length <
                Math.max(
                  options.showEMA ? options.ema : 0,
                  options.showRSI ? options.rsi : 0,
                ) && <small>Indicator warming up</small>}
            </div>
            <Chart
              bars={bars}
              multiple={m}
              interval={f.interval}
              prefs={options}
              state={st}
              levels={levels}
              drawings={f.drawings}
              tool={readonly ? "browse" : tool}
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
              ) : (
                draft && (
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
                        onChange={(v) => {
                          const entry = v / m;
                          edit({
                            ...draft,
                            market: false,
                            entry,
                            targets:
                              draft.targets.length === 1
                                ? [
                                    {
                                      price: entry + 2 * (entry - draft.stop),
                                      share: 100,
                                    },
                                  ]
                                : draft.targets,
                          });
                        }}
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
                      onClick={() =>
                        act("Confirm setup", () => place(st, draft))
                      }
                    >
                      Confirm {draft.stop < draft.entry ? "long" : "short"}{" "}
                      setup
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
                )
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
            </>
          ) : !finished ? (
            <>
              <Btn
                disabled={busy || (!!draft && panel === "setup")}
                aria-label={playing ? "Pause playback" : "Play market"}
                onClick={() => setPlaying(!playing)}
              >
                {playing ? <Pause size={16} /> : <Play size={16} />}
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
              <Btn disabled={busy} onClick={() => step(1)}>
                <StepForward size={16} />
                +1
              </Btn>
              <Btn disabled={busy} onClick={() => step(5)}>
                <ChevronsRight size={16} />
                +5
              </Btn>
              <span className="spacer" />
              {!live && (
                <Btn primary onClick={startSetup} disabled={busy}>
                  <Plus size={16} />
                  Setup
                </Btn>
              )}
              <Btn
                onClick={() => {
                  pause();
                  setConfirmEnd(true);
                }}
              >
                Finish
              </Btn>
            </>
          ) : (
            <>
              <Btn primary onClick={next}>
                Next scenario <ArrowRight size={16} />
              </Btn>
              <Btn onClick={openReplay}>View replay</Btn>
            </>
          )}
        </div>
      </section>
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
        {replay && (
          <p>
            {f.action} · {utc(st.time)}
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
                <Numeric
                  label="Protective stop"
                  value={st.stop * m}
                  step={0.01}
                  onChange={(v) => adjust("Stop", v / m)}
                />
                {st.targets.map((t, i) => (
                  <Numeric
                    key={i}
                    label={"Outstanding TP " + (i + 1)}
                    value={t.price * m}
                    step={0.01}
                    onChange={(v) => adjust("TP " + (i + 1), v / m)}
                  />
                ))}
                <Btn onClick={() => adjust("Stop", st.entry)}>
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
            {a.source.venue} · {sc.origin}
          </p>
        )}
        {finished && !replay && <p>{last(a).action}</p>}
      </section>
      <footer className="attribution">
        <span>
          Modeled fee 0.05% per fill ·{" "}
          {sc.origin === "real"
            ? "Binance Vision · CC BY-NC-SA 4.0"
            : "Deterministic synthetic data"}
        </span>
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
          TradingView Lightweight Charts™ · Copyright (с) 2025 TradingView,
          Inc.
        </a>
      </footer>
    </main>
  );
}
