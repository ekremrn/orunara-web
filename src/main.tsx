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
  Play,
  SlidersHorizontal,
  ChevronRight,
  Monitor,
  Clock3,
  X,
} from "lucide-react";
import { select, candles, manifest, previousSource, type Filters } from "./api";
import { initial, settle, durations } from "./engine";
import { active, last, save, seen, type Attempt } from "./records";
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
    [current, setCurrent] = useState<Attempt>(),
    [sheet, setSheet] = useState(false),
    [filters, setFilters] = useState(initialFilters),
    [confirm, setConfirm] = useState<"Arcade" | "Practice" | null>(null),
    [busy, setBusy] = useState(false),
    [message, notify] = useState("");
  const refresh = () =>
    active()
      .then(setCurrent)
      .catch((e) => notify("Browser storage unavailable. " + e.message));
  useEffect(() => {
    refresh();
    const load = () => refresh();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);
  async function start(mode: "Arcade" | "Practice", replace = false) {
    if (busy) return;
    setConfirm(null);
    setBusy(true);
    notify("");
    try {
      const old = await active();
      if (old && !replace) {
        setConfirm(mode);
        return;
      }
      const s = await select(
          await seen(),
          mode === "Practice" ? filters : undefined,
        ),
        man = await manifest(s.id),
        iv = mode === "Practice" ? filters.interval : s.interval,
        p = await candles(s.id, "history", s.anchor, iv);
      if (!p.bars.length) throw Error("Verified chart context is unavailable.");
      if (old) {
        const fr = last(old),
          src = await previousSource(old.manifest.scenario.id, old.source);
        await save({
          ...old,
          status: fr.state.initialRisk ? "trade" : "abandoned",
          finished: Date.now(),
          source: src,
          draft: undefined,
          events: [
            ...old.events,
            {
              ...fr,
              state: settle(fr.state),
              action: "Ended to start another scenario",
            },
          ],
        });
      }
      const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
        n.toString(16).padStart(8, "0"),
      ).join("");
      const a = await save(
        {
          id,
          version: 1,
          revision: 0,
          created: Date.now(),
          manifest: man,
          mode,
          entryInterval: iv,
          status: "active",
          minutes: [],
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
        [p],
      );
      setAttempt(a);
      setCurrent(a);
      setSheet(false);
      setPage("workspace");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Network request failed.");
    } finally {
      setBusy(false);
    }
  }
  function nav(p: "home" | "stats") {
    setConfirm(null);
    notify("");
    setSheet(false);
    setPage(p);
    refresh();
  }
  const replay = (a: Attempt, play = false) => {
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
            className={page === "home" ? "selected" : ""}
            onClick={() => nav("home")}
          >
            <Monitor size={15} />
            Desk
          </button>
          <button
            className={page === "stats" ? "selected" : ""}
            onClick={() => nav("stats")}
          >
            <ChartNoAxesColumnIncreasing size={15} />
            My Stats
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
      {confirm && (
        <div className="confirmation" role="alert">
          <p>
            Start another session? The current attempt will end and any open
            position will close at the visible price.
          </p>
          <Btn onClick={() => setConfirm(null)}>Keep session</Btn>
          <Btn primary disabled={busy} onClick={() => start(confirm, true)}>
            End and continue
          </Btn>
        </div>
      )}
      {page === "home" ? (
        <main className="home">
          <div className="deskheading">
            <h1>Practice desk</h1>
            <p>Trade a historical chart, one decision at a time.</p>
          </div>
          <div className="chooser">
            <div className="choicebody">
              <span className="eyebrow">ARCADE</span>
              <h2>Open a paper trade</h2>
              <p>Draw a market. See the trading style and time window before you enter.</p>
              <Btn primary disabled={busy} onClick={() => start("Arcade")}>
                <Play size={16} />
                {busy ? "Opening…" : "Play Random"}
                <ArrowRight size={16} />
              </Btn>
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
          <button
            className="menurow"
            onClick={() => setSheet(!sheet)}
            aria-expanded={sheet}
          >
            <span className="iconbox">
              <SlidersHorizontal />
            </span>
            <span>
              <b>Practice</b>
              <small>Choose your market conditions</small>
            </span>
            <ChevronRight />
          </button>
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
                Start practice <ArrowRight size={15} />
              </Btn>
            </div>
          )}
          {current && (
            <button
              className="menurow"
              onClick={() => {
                setConfirm(null);
                setAttempt(current);
                setPage("workspace");
              }}
            >
              <span className="iconbox">
                <Clock3 />
              </span>
              <span>
                <b>Resume</b>
                <small>
                  {current.mode} · {current.manifest.scenario.style} ·{" "}
                  {last(current).state.status}
                </small>
              </span>
              <ArrowRight />
            </button>
          )}
          <button className="menurow" onClick={() => nav("stats")}>
            <span className="iconbox">
              <ChartNoAxesColumnIncreasing />
            </span>
            <span>
              <b>My Stats</b>
              <small>Review performance and replay sessions</small>
            </span>
            <ChevronRight />
          </button>
        </main>
      ) : page === "stats" ? (
        <Stats replay={replay} notify={notify} reset={refresh} />
      ) : (
        attempt && (
          <Workspace
            key={attempt.id + page}
            attempt={attempt}
            onSave={(a) => {
              setAttempt(a);
              setCurrent(a.status === "active" ? a : undefined);
            }}
            openingNext={busy}
            next={() => start(attempt.mode)}
            replay={page === "replay"}
            playTrade={page === "replay" && playTrade}
            openReplay={(play) => replay(attempt, play)}
            notify={notify}
          />
        )
      )}
    </Shell>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
