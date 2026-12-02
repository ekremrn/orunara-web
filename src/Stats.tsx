import { useEffect, useRef, useState } from "react";
import { Download, Upload, Trash2, ChevronRight } from "lucide-react";
import {
  all,
  archive,
  clearData,
  last,
  metrics,
  restore,
  type Attempt,
} from "./records";
import { realized } from "./engine";
import { StudyComparison } from "./StudyComparison";
import { Btn, Select, signed } from "./ui";
function entryInterval(a: Attempt) {
  return (
    a.events.find((frame) => frame.state.initialRisk > 0)?.interval ??
    a.entryInterval
  );
}
export function Stats({
  replay,
  notify,
  reset, repeat, busy,
}: {
  replay: (a: Attempt) => void;
  notify: (s: string) => void;
  reset: () => void;
  repeat: (a: Attempt) => void;
  busy: boolean;
}) {
  const [rows, setRows] = useState<Attempt[]>([]),
    [comparison, setComparison] = useState<string>(),
    [mode, setMode] = useState(""),
    [range, setRange] = useState("All time"),
    [origin, setOrigin] = useState(""),
    [group, setGroup] = useState("Style"),
    [confirm, setConfirm] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    refresh = () =>
      all()
        .then(setRows)
        .catch((e) => notify(e.message));
  useEffect(() => {
    refresh();
  }, []);
  const selected = rows
    .filter(
      (a) =>
        (!origin || a.manifest.scenario.origin === origin) &&
        (!mode || (a.mode === "Arcade" ? "Random" : "Filtered") === mode) &&
        (range === "All time" ||
          a.created > Date.now() - (range === "7 days" ? 7 : 30) * 86400000),
    )
    .sort((a, b) => b.created - a.created);
  const m = metrics(selected),
    trades = selected.filter((a) => a.status === "trade");
  const groups = new Map<string, Attempt[]>();
  for (const a of trades) {
    const s = last(a).state,
      k =
        group === "Style"
          ? a.manifest.scenario.style
          : group === "Entry timeframe"
            ? entryInterval(a)
            : group === "Direction"
              ? s.side === 1
                ? "Long"
                : "Short"
              : s.setup?.tag || "Untagged";
    groups.set(k, [...(groups.get(k) || []), a]);
  }
  async function download() {
    try {
      const b = new Blob([JSON.stringify(await archive())], {
          type: "application/json",
        }),
        url = URL.createObjectURL(b),
        a = document.createElement("a");
      a.href = url;
      a.download = "orunara-history.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      notify(String(e));
    }
  }
  const lo = Math.min(...m.curve),
    hi = Math.max(...m.curve);
  const y = (r: number) => 82 - (72 * (r - lo)) / (hi - lo || 1);
  return (
    <main className="stats">
      <div className="eyebrow">LOCAL RECORDS</div>
      <h1>History</h1>
      <div className="filters">
        <Select
          label="Data source"
          options={["", "synthetic", "real"]}
          value={origin}
          onChange={setOrigin}
        />
        <Select
          label="Mode"
          options={["", "Random", "Filtered"]}
          value={mode}
          onChange={setMode}
        />
        <Select
          label="Time range"
          options={["All time", "7 days", "30 days"]}
          value={range}
          onChange={setRange}
        />
      </div>
      <section className="ledger">
        <h2>Session history</h2>
        {selected.map(a => {
          const state = last(a).state;
          const prior = rows.filter(b => a.status === "trade" && b.status === "trade" && b.manifest.scenario.id === a.manifest.scenario.id && b.finished! < a.finished!).sort((l,r) => r.finished! - l.finished!)[0];
          return <div key={a.id} className="study-record">
            <button className="historyrow" onClick={() => replay(a)}>
              <span>{new Date(a.created).toLocaleDateString()} · {a.manifest.scenario.style} · {entryInterval(a)}</span>
              <span>{a.status === "active" ? "In progress" : a.status === "trade" ? "Completed" : a.status} {state.initialRisk ? (state.side === 1 ? "Long " : "Short ") + signed(realized(state)) : ""}<ChevronRight size={16}/></span>
            </button>
            {prior && <Btn aria-expanded={comparison === a.id} onClick={() => setComparison(comparison === a.id ? undefined : a.id)}>Compare entries</Btn>}
            {prior && comparison === a.id && <StudyComparison previous={prior} current={a}/>}
            {a.status !== "active" && <Btn disabled={busy} onClick={() => repeat(a)}>Open this chart again</Btn>}
          </div>;
        })}
        {!selected.length && <p>No sessions match this view.</p>}
      </section>
      <section className="ledger">
        <h2>Performance</h2>
        <div className="numbers">
          {[
            ["Closed trades", m.n],
            ["Net R", signed(m.sum)],
            ["Average R", m.n ? signed(m.avg) : "—"],
            ["Win rate", m.n ? (m.win * 100).toFixed(1) + "%" : "—"],
            [
              "Profit factor",
              !m.n ? "—" : m.pf === null ? "No losses" : m.pf.toFixed(2),
            ],
            ["Max drawdown", m.dd.toFixed(2) + "R"],
          ].map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        {m.n ? (
          <>
            <small>Cumulative net R · {m.n} closed trades. 1R is the risk you planned for a trade.</small>
            <svg
              className="curve"
              viewBox="0 0 600 90"
              role="img"
              aria-label={"Cumulative net R " + m.curve.map(signed).join(", ")}
            >
              <line x1="0" y1={y(0)} x2="600" y2={y(0)} stroke="#506064" />
              <polyline
                points={m.curve
                  .map((r, i) => (600 * i) / (m.curve.length - 1) + "," + y(r))
                  .join(" ")}
                fill="none"
                stroke="#e6c98d"
                strokeWidth="2"
              />
            </svg>
          </>
        ) : (
          <p>Complete a trade to see your cumulative net R.</p>
        )}
        <Select
          label="Breakdown"
          options={["Style", "Entry timeframe", "Direction", "Setup tag"]}
          value={group}
          onChange={setGroup}
        />
        {[...groups].map(([k, g]) => (
          <p key={k}>
            {k} · {g.length} trades · {signed(metrics(g).sum)}
          </p>
        ))}
      </section>
      <section className="ledger">
        <h2>Decisions</h2>
        <div className="behaviors">
          {[
            "Widen stop",
            "Move to entry",
            "Partial target fill",
            "Manual close",
          ].map((k) => (
            <p key={k}>
              <b>
                {
                  trades.filter((a) =>
                    k === "Manual close"
                      ? last(a).state.fills.some((f) => f.kind === "manual")
                      : k === "Partial target fill"
                        ? last(a).state.fills.some(
                            (f) => f.kind === "target" && f.qty < 1,
                          )
                        : a.events.some((e) => e.action === k),
                  ).length
                }{" "}
                / {m.n}
              </b>{" "}
              trades · {k}
            </p>
          ))}
        </div>
        <p>
          {["skipped", "expired", "abandoned"]
            .map((s) => selected.filter((a) => a.status === s).length + " " + s)
            .join(" · ")}
        </p>
      </section>
      <section className="ledger">
        <h2>Browser storage</h2>
        <p>
          Records stay in this browser at this site address. Export a copy to
          keep your history or move it to another device.
        </p>
        <div className="row">
          <Btn onClick={download}>
            <Download />
            Export history
          </Btn>
          <Btn onClick={() => input.current?.click()}>
            <Upload />
            Import history
          </Btn>
          <Btn onClick={() => setConfirm(true)}>
            <Trash2 />
            Delete local data
          </Btn>
        </div>
        <input
          hidden
          ref={input}
          type="file"
          accept=".json,application/json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              const n = await restore(JSON.parse(await file.text()));
              await refresh();
              reset();
              notify("Imported " + n + " attempts.");
            } catch (err) {
              notify(String(err));
            }
          }}
        />
        {confirm && (
          <div className="confirmation">
            <p>
              Delete all attempts, seen episodes, preferences and replay
              evidence at this address?
            </p>
            <Btn onClick={() => setConfirm(false)}>Keep data</Btn>
            <Btn
              onClick={async () => {
                try {
                  await clearData();
                  await refresh();
                  reset();
                  setConfirm(false);
                } catch (e) {
                  notify(String(e));
                }
              }}
            >
              Confirm deletion
            </Btn>
          </div>
        )}
      </section>
    </main>
  );
}
