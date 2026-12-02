import { useEffect, useState } from "react";
import { evidence, utc } from "./data";
import { durations, realized, type Bar } from "./engine";
import { last, type Attempt } from "./records";
import { signed } from "./ui";

export function StudyComparison({previous, current}: {previous: Attempt; current: Attempt}) {
  const [bars, setBars] = useState<Bar[]>([]);
  const [error, setError] = useState("");
  const first = last(previous).state.fills.find(fill => fill.kind === "entry");
  const next = last(current).state.fills.find(fill => fill.kind === "entry");
  useEffect(() => {
    if (!first || !next) return;
    let mounted = true;
    setBars([]);
    setError("");
    const study = first.time > next.time ? previous : current;
    const frame = last(study);
    evidence(study, frame, new Map()).then(series => {
      if (mounted) setBars(series.map(bar => ({...bar, t: Math.min(frame.state.time, bar.t + durations[frame.interval])})));
    }).catch(e => { if (mounted) setError(e.message); });
    return () => { mounted = false; };
  }, [previous, current, first, next]);
  if (!first || !next) return null;
  const delta = (next.time - first.time) / 60;
  const lowTime = Math.min(first.time, next.time);
  const highTime = Math.max(first.time, next.time);
  const visible = bars.filter(b => b.t >= lowTime - 3600 && b.t <= highTime + 3600);
  const prices = [first.price, next.price, ...visible.map(b => b.c)];
  const low = Math.min(...prices), high = Math.max(...prices);
  const start = Math.min(visible[0]?.t ?? lowTime, lowTime);
  const end = Math.max(visible.at(-1)?.t ?? highTime, highTime);
  const x = (time: number) => 70 + 500 * (time-start) / (end-start || 1);
  const y = (price: number) => 108 - 78 * (price-low) / (high-low || 1);
  return <section className="comparison" aria-label="Entry comparison">
    <h3>Two studies of this chart</h3>
    {visible.length > 0 && <svg viewBox="0 0 640 140" role="img" aria-label="Price chart showing both entries">
      <polyline points={visible.map(b => x(b.t) + "," + y(b.c)).join(" ")} fill="none" stroke="#739a8e" strokeWidth="2"/>
      {[first, next].map((fill, i) => <g key={i} fill={i ? "#d4ec94" : "#e6c98d"}>
        <circle cx={x(fill.time)} cy={y(fill.price)} r={i ? 3 : 5}/>
        <text textAnchor="middle" x={x(fill.time)} y={y(fill.price) + (i ? 18 : -10)}>{i ? "This entry" : "Previous entry"}</text>
      </g>)}
    </svg>}
    {error && <p role="alert">{error}</p>}
    <p>Previous · {utc(first.time)} · {signed(realized(last(previous).state))}</p>
    <p>This session · {utc(next.time)} · {signed(realized(last(current).state))}</p>
    <strong>{delta === 0 ? "Same entry time" : Math.abs(delta) + " minutes " + (delta < 0 ? "earlier" : "later")}</strong>
  </section>;
}
