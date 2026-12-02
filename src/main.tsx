import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@radix-ui/themes/styles.css";
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./style.css";
import {
  ArrowRight,
  ChartNoAxesColumnIncreasing,
  SlidersHorizontal,
  Monitor,
  X,
} from "lucide-react";
import { select, candles, session, type Filters } from "./api";
import { initial, realized, durations } from "./engine";
import { all, last, save, type Attempt } from "./records";
import { Workspace } from "./Workspace";
import { Stats } from "./Stats";
import { Shell, Wordmark, Btn, Select } from "./ui";
const initialFilters: Filters = {
  style: "intraday",
  interval: "15m",
  volatility: "",
  regime: "",
};
function App() {
  const [page, setPage] = useState<"home" | "workspace" | "stats" | "replay">(
      "home",
    ),
    [playTrade, setPlayTrade] = useState(false),
    [attempt, setAttempt] = useState<Attempt>(),
    [recent, setRecent] = useState<Attempt[]>([]),
    [sheet, setSheet] = useState(false),
    [filters, setFilters] = useState(initialFilters),
    [busy, setBusy] = useState(false),
    [message, notify] = useState(""),
    [intro, setIntro] = useState(() => !localStorage.getItem("orunara.intro")),
    [novice, setNovice] = useState(true);
  const markIntro = () => {
    localStorage.setItem("orunara.intro", "1");
    setIntro(false);
  };
  const refresh = () =>
    all().then(rows => {
      setRecent(rows.sort((a,b) => b.created - a.created));
      setNovice(
        // An open session keeps its guided experience; reloads included.
        !sessionStorage.getItem("workspaceAttempt") &&
          !localStorage.getItem("orunara.intro") &&
          !rows.some(a => a.status === "trade"),
      );
    })
    .catch(e => notify(e.message));
  useEffect(() => {
    refresh();
    const id = sessionStorage.getItem("workspaceAttempt");
    if (id) all().then(rows => {
      const saved = rows.find(row => row.id === id);
      if (saved) open(saved);
    }).catch(e => notify(e.message));
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  function open(a: Attempt) {
    sessionStorage.setItem("workspaceAttempt", a.id);
    setAttempt(a);
    setPage("workspace");
  }
  async function start(mode: "Arcade" | "Practice", prior?: Attempt) {
    if (busy) return;
    setBusy(true);
    notify("");
    try {
      const id = prior?.manifest.scenario.id ??
        (await select(new Set(), mode === "Practice" ? filters : undefined)).scenario.id;
      const sess = await session(id);
      const man = sess.manifest, s = man.scenario;
      const iv = prior?.entryInterval ?? (mode === "Practice" ? filters.interval : s.interval);
      const p = iv === s.interval ? sess.history : await candles(s.id, "history", iv, s.anchor);
      if (!p.bars.length) throw Error("Verified chart context is unavailable.");
      const attemptId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
        n.toString(16).padStart(8, "0"),
      ).join("");
      const a = await save(
        {
          id: attemptId,
          version: 1,
          revision: 0,
          created: Date.now(),
          manifest: man,
          mode,
          entryInterval: iv,
          status: "active",
          minutes: sess.minutes.bars.length ? [sess.minutes.key] : [],
          events: [
            {
              state: initial(s.anchor, Number(s.priceE8) / 1e8),
              action: "Scenario opened",
              drawings: [],
              interval: iv,
              baseAt: s.anchor,
              context: [p.key],
            },
          ],
        },
        [p, sess.minutes],
      );
      open(a);
      setSheet(false);
      markIntro();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Network request failed.");
    } finally {
      setBusy(false);
    }
  }
  function nav(p: "home" | "stats") {
    sessionStorage.removeItem("workspaceAttempt");
    notify("");
    setSheet(false);
    setPage(p);
    refresh();
  }
  const replay = (a: Attempt, play = false) => {
    if (a.status === "active") return open(a);
    sessionStorage.removeItem("workspaceAttempt");
    setPlayTrade(play);
    setAttempt(a);
    setPage("replay");
  };
  return (
    <Shell>
      <header className="top">
        <button
          className="brand"
          aria-label="Orunara home"
          onClick={() => nav("home")}
        >
          <Wordmark />
        </button>
        <nav>
          <button
            className={page === "home" || page === "workspace" ? "selected" : ""}
            onClick={() => nav("home")}
          >
            <Monitor size={15} />
            Workspace
          </button>
          <button
            className={page === "stats" ? "selected" : ""}
            onClick={() => nav("stats")}
          >
            <ChartNoAxesColumnIncreasing size={15} />
            History
          </button>
        </nav>
        <span className="local">
          <i />
          Paper trading
        </span>
      </header>
      {message && (
        <div role="alert" className="toast">
          {message}
          <button aria-label="Dismiss message" onClick={() => notify("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {page === "home" ? (
        <main className="home">
          {intro && (
            <div className="intro-banner" role="note">
              <p>
                <strong>A practice desk on real history.</strong> You're seeing
                a real market frozen just before the move. Read the chart, place
                your trade, then step forward to watch how it really unfolded.
                Nothing leaves your device.
              </p>
              <Btn onClick={markIntro}>Got it</Btn>
            </div>
          )}
          <div className="chooser study-intro">
            <div className="choicebody">
              <h1>Chart workspace</h1>
              <p>Open a historical market and follow it one candle at a time.</p>
              <div className="row">
                <Btn primary disabled={busy} onClick={() => start("Arcade")}>{busy ? "Opening…" : "Open chart"} <ArrowRight size={16}/></Btn>
                <Btn aria-expanded={sheet} onClick={() => setSheet(!sheet)}><SlidersHorizontal size={16}/>Choose conditions</Btn>
              </div>
            </div>
            <div className="motif" aria-hidden="true">
              {[
                32, 38, 34, 41, 46, 43, 48, 54, 50, 56, 53, 59, 64, 60, 57, 63,
                66, 71, 68, 74, 78, 73, 80, 84,
              ].map((v, i) => (
                <i
                  key={i}
                  style={{
                    bottom: v + "%",
                    height: 6 + (i % 6) + "%",
                    color: i % 3 === 0 ? "#977076" : "#739a8e",
                  }}
                />
              ))}
            </div>
          </div>
          {sheet && (
            <div className="filterbox">
              <div className="filters">
                <Select
                  label="Style"
                  options={["scalp", "intraday", "swing"]}
                  value={filters.style}
                  onChange={(style) =>
                    setFilters({
                      ...filters,
                      style,
                      interval: { scalp: "5m", intraday: "15m", swing: "4h" }[
                        style
                      ]!,
                    })
                  }
                />
                <Select
                  label="Initial interval"
                  options={Object.keys(durations)}
                  value={filters.interval}
                  onChange={(interval) => setFilters({ ...filters, interval })}
                />
                <Select
                  label="Volatility"
                  options={["", "low", "high"]}
                  value={filters.volatility}
                  onChange={(volatility) =>
                    setFilters({ ...filters, volatility })
                  }
                />
                <Select
                  label="Regime"
                  options={["", "range", "trend"]}
                  value={filters.regime}
                  onChange={(regime) => setFilters({ ...filters, regime })}
                />
              </div>
              <Btn primary disabled={busy} onClick={() => start("Practice")}>
                Open filtered chart <ArrowRight size={15} />
              </Btn>
            </div>
          )}
          {recent.length > 0 && <section className="recent-studies">
            <h2>Recent sessions</h2>
            {recent.slice(0,5).map(row => {
              const state = last(row).state;
              return <button key={row.id} className="historyrow" onClick={() => replay(row)}>
                <span>{new Date(row.created).toLocaleDateString()} · {row.manifest.scenario.style}</span>
                <span>{state.initialRisk ? (state.side === 1 ? "Long" : "Short") : "—"}</span>
                <span>{row.status === "trade" ? realized(state).toFixed(2) + "R" : "—"}</span>
                <span>{row.status === "active" ? "In progress" : row.status === "trade" ? "Completed" : row.status}</span>
              </button>;
            })}
          </section>}
        </main>
      ) : page === "stats" ? (
        <Stats replay={replay} notify={notify} reset={refresh} repeat={a => start(a.mode, a)} busy={busy} />
      ) : (
        attempt && (
          <Workspace
            key={attempt.id + page}
            attempt={attempt}
            onSave={(a) => {
              setAttempt(a);
            }}
            leave={() => nav("home")}
            openingNext={busy}
            next={() => start(attempt.mode)}
            replay={page === "replay"}
            playTrade={page === "replay" && playTrade}
            openReplay={(play) => replay(attempt, play)}
            notify={notify}
            novice={novice}
          />
        )
      )}
    </Shell>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
