import { useLayoutEffect, useRef, useState } from "react";
import {
  createChart,
  createSeriesMarkers,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  ColorType,
  CrosshairMode,
  type ISeriesApi,
  type AutoscaleInfo,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { bucket, type Bar, type State } from "./engine";
import type { Drawing, Prefs } from "./records";
import { fillTime, indicators, utc } from "./data";
export type Level = {
  name: string;
  p: number;
  color: string;
  editable: boolean;
};
type Props = {
  bars: Bar[];
  multiple: number;
  interval: string;
  prefs: Prefs;
  state: State;
  levels: Level[];
  drawings: Drawing[];
  tool: string;
  onTap: (p: number, t: number) => void;
  onDrag: (name: string, p: number) => void;
  readonly: boolean;
  onDrawing: (index: number, handle: number, p: number, t: number) => void;
  onOlder: () => void;
  onEdit: () => void;
};
const up = "#54dca8",
  down = "#f17d89",
  brass = "#e6c98d";
function create(el: HTMLDivElement) {
  const chart = createChart(el, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: "#293237" },
      textColor: "#aab7b8",
      fontFamily: "IBM Plex Mono, monospace",
      fontSize: 10,
      attributionLogo: false,
    },
    grid: { vertLines: { color: "#333e42" }, horzLines: { color: "#354044" } },
    rightPriceScale: {
      borderColor: "#465155",
      scaleMargins: { top: 0.12, bottom: 0.18 },
    },
    timeScale: {
      borderColor: "#465155",
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 5,
      barSpacing: 8,
      tickMarkFormatter: (t: Time) => utc(Number(t)).split(" UTC")[0],
    },
    localization: {
      timeFormatter: (t: Time) => utc(Number(t)),
      priceFormatter: (p: number) => p.toFixed(3),
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: "#9aabae" },
      horzLine: { color: "#9aabae" },
    },
    handleScroll: { vertTouchDrag: false, horzTouchDrag: true },
    handleScale: { pinch: true },
  });
  const candle = chart.addSeries(CandlestickSeries, {
    upColor: up,
    downColor: down,
    borderVisible: false,
    wickUpColor: up,
    wickDownColor: down,
    priceLineColor: "#aab7b8",
    priceFormat: { type: "price", precision: 3, minMove: 0.001 },
  });
  const vol = chart.addSeries(HistogramSeries, {
    priceScaleId: "vol",
    lastValueVisible: false,
    priceLineVisible: false,
  });
  vol.priceScale().applyOptions({ scaleMargins: { top: 0.88, bottom: 0 } });
  const ema = chart.addSeries(LineSeries, {
    color: "#c4b08a",
    lineWidth: 1,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  });
  const rsi: ISeriesApi<"Line"> | null = null;
  const markers = createSeriesMarkers(candle, []);
  return {
    chart,
    candle,
    vol,
    ema,
    rsi: rsi as ISeriesApi<"Line"> | null,
    markers,
  };
}
export function Chart(props: Props) {
  const el = useRef<HTMLDivElement>(null),
    box = useRef<HTMLDivElement>(null),
    api = useRef<ReturnType<typeof create> | null>(null),
    current = useRef(props);
  current.current = props;
  const [, redraw] = useState(0),
    [drag, setDrag] = useState<{ name: string; p: number } | null>(null),
    grabOffset = useRef(0),
    last = useRef({ first: 0, len: 0, iv: "" });
  useLayoutEffect(() => {
    if (!el.current) return;
    const a = create(el.current);
    api.current = a;
    const sync = () => redraw((x) => x + 1);
    let timer: ReturnType<typeof setTimeout>;
    a.chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      sync();
      clearTimeout(timer);
      if (range && range.from < 8)
        timer = setTimeout(() => current.current.onOlder(), 150);
    });
    const obs = new ResizeObserver(sync);
    obs.observe(el.current);
    return () => {
      obs.disconnect();
      clearTimeout(timer);
      api.current = null;
      a.chart.remove();
    };
  }, []);
  useLayoutEffect(() => {
    const a = api.current;
    if (!a) return;
    const { multiple: m, bars, prefs: p } = props;
    const old = last.current,
      range = a.chart.timeScale().getVisibleLogicalRange();
    const time = (t: number) => t as UTCTimestamp;
    const series = bars.map((b) => ({
      time: time(b.t),
      open: b.o * m,
      high: b.h * m,
      low: b.l * m,
      close: b.c * m,
    }));
    a.candle.setData(series);
    const derived = indicators(bars, p.ema, p.rsi);
    a.vol.setData(
      p.volume
        ? bars.map((b) => ({
            time: time(b.t),
            value: b.v,
            color: b.c >= b.o ? "#416b60" : "#775658",
          }))
        : [],
    );
    a.ema.setData(
      p.showEMA
        ? derived.flatMap((v, i) =>
            v.ema === undefined
              ? []
              : [{ time: time(bars[i].t), value: v.ema * m }],
          )
        : [],
    );
    if (p.showRSI && !a.rsi)
      a.rsi = a.chart.addSeries(
        LineSeries,
        {
          color: "#aabbd7",
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        },
        1,
      );
    if (!p.showRSI && a.rsi) {
      a.chart.removeSeries(a.rsi);
      a.rsi = null;
    }
    a.rsi?.setData(
      p.showRSI
        ? derived.flatMap((v, i) =>
            v.rsi === undefined
              ? []
              : [{ time: time(bars[i].t), value: v.rsi }],
          )
        : [],
    );
    const panes = a.chart.panes();
    if (panes[1])
      panes[1].setHeight(
        p.showRSI
          ? Math.max(65, Math.round((el.current?.offsetHeight || 400) * 0.18))
          : 1,
      );
    a.markers.setMarkers(
      props.state.fills
        .filter((f) => fillTime(f.time, props.interval) >= (bars[0]?.t ?? 0))
        .map((f) => ({
          time: time(fillTime(f.time, props.interval)),
          position: f.kind === "entry" ? "belowBar" : "aboveBar",
          shape: f.kind === "entry" ? "arrowUp" : "circle",
          color: f.kind === "stop" ? down : brass,
          text: f.kind,
        })),
    );
    if (bars.length) {
      const count = window.innerWidth < 600 ? 48 : 132;
      if (old.iv !== props.interval || !range || !old.len)
        a.chart.timeScale().setVisibleLogicalRange({
          from: bars.length - count,
          to: bars.length + 4,
        });
      else if (bars[0].t < old.first) {
        const shift = bars.findIndex((b) => b.t === old.first);
        if (shift >= 0)
          a.chart.timeScale().setVisibleLogicalRange({
            from: range.from + shift,
            to: range.to + shift,
          });
      } else if (bars.length > old.len && range.to >= old.len - 2)
        a.chart.timeScale().setVisibleLogicalRange({
          from: range.from + bars.length - old.len,
          to: range.to + bars.length - old.len,
        });
      last.current = { first: bars[0].t, len: bars.length, iv: props.interval };
    }
    redraw((x) => x + 1);
  }, [
    props.bars,
    props.interval,
    props.prefs,
    props.multiple,
    props.state.fills,
  ]);
  const levelRange = props.levels.map((l) => l.p * props.multiple).join(",");
  useLayoutEffect(() => {
    const series = api.current?.candle;
    if (!series) return;
    const values = levelRange ? levelRange.split(",").map(Number) : [];
    series.applyOptions({
      autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
        const info = base();
        if (!info?.priceRange || !values.length) return info;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(info.priceRange.minValue, ...values),
            maxValue: Math.max(info.priceRange.maxValue, ...values),
          },
        };
      },
    });
    const frame = requestAnimationFrame(() => redraw((v) => v + 1));
    return () => cancelAnimationFrame(frame);
  }, [levelRange]);
  const a = api.current,
    price = (y: number) => {
      const p = a?.candle.coordinateToPrice(y);
      return p == null ? undefined : p / props.multiple;
    };
  function point(e: React.PointerEvent) {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  const y = (p: number) =>
    a?.candle.priceToCoordinate(p * props.multiple) ?? -1000;
  const x = (t: number) =>
    a?.chart
      .timeScale()
      .timeToCoordinate(bucket(t, props.interval) as UTCTimestamp) ?? -1000;
  const width = Math.max(1, (box.current?.clientWidth || 600) - 70);
  const view = a?.chart.timeScale().getVisibleRange();
  return (
    <div
      className="plot"
      ref={box}
      role="region"
      aria-label="Anonymous price chart"
      aria-description={
        view
          ? utc(Number(view.from)) + " to " + utc(Number(view.to))
          : undefined
      }
    >
      <div className="canvas" ref={el} />
      <svg className="overlay" aria-hidden="true">
        {props.drawings.map((d, i) => {
          const [p, q] = d.points;
          return d.kind === "level" ? (
            <line
              key={i}
              x1="0"
              x2={width}
              y1={y(p.p)}
              y2={y(p.p)}
              stroke={brass}
              strokeDasharray="7 4"
            />
          ) : q ? (
            <g key={i}>
              <line
                x1={x(p.t)}
                x2={x(q.t)}
                y1={y(p.p)}
                y2={y(q.p)}
                stroke={brass}
              />
              {d.kind === "rr" && (
                <>
                  <rect
                    x={Math.min(x(p.t), x(q.t))}
                    width={Math.abs(x(q.t) - x(p.t)) || 45}
                    y={Math.min(y(p.p), y(q.p))}
                    height={Math.abs(y(q.p) - y(p.p))}
                    fill={down}
                    opacity=".18"
                  />
                  <line
                    x1={x(p.t)}
                    x2={x(q.t)}
                    y1={y(p.p + 2 * (p.p - q.p))}
                    y2={y(p.p + 2 * (p.p - q.p))}
                    stroke={up}
                  />
                </>
              )}
            </g>
          ) : (
            <circle key={i} cx={x(p.t)} cy={y(p.p)} r="4" fill={brass} />
          );
        })}
        {props.levels.map((l) => {
          const cy = y(drag?.name === l.name ? drag.p : l.p);
          return (
            <g key={l.name}>
              <line
                x1="0"
                x2={width}
                y1={cy}
                y2={cy}
                stroke={l.color}
                strokeDasharray={l.name === "Stop" ? "3 4" : "8 4"}
              />
              <text x="12" y={cy - 4} fill={l.color}>
                {l.name}
              </text>
              {!l.editable && (
                <circle cx={width - 25} cy={cy} r="4" fill={l.color} />
              )}
            </g>
          );
        })}
      </svg>
      {props.tool !== "browse" && (
        <div
          className="placement"
          aria-label="Place chart point"
          onPointerDown={(e) => {
            const { x, y } = point(e),
              p = price(y),
              t = a?.chart.timeScale().coordinateToTime(x);
            if (p !== undefined && t != null) props.onTap(p, Number(t));
          }}
        />
      )}
      {!props.readonly &&
        props.tool === "browse" &&
        props.drawings.flatMap((d, i) =>
          d.points.map((pt, j) => (
            <button
              key={i + "-" + j}
              className="handle drawinghandle"
              aria-label={`Drag drawing ${i + 1} point ${j + 1}`}
              style={{ top: y(pt.p) - 22, left: x(pt.t) - 22 }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                props.onEdit();
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  const coord = point(e);
                  e.currentTarget.style.left = coord.x - 22 + "px";
                  e.currentTarget.style.top = coord.y - 22 + "px";
                }
              }}
              onPointerUp={(e) => {
                const coord = point(e),
                  p = price(coord.y),
                  t = a?.chart.timeScale().coordinateToTime(coord.x);
                if (p !== undefined && t != null)
                  props.onDrawing(i, j, p, Number(t));
                e.currentTarget.releasePointerCapture(e.pointerId);
              }}
            >
              <i />
            </button>
          )),
        )}
      {props.levels
        .filter((l) => l.editable)
        .map((l, i) => (
          <button
            key={l.name}
            aria-label={"Drag " + l.name}
            className="handle"
            style={{
              top: y(drag?.name === l.name ? drag.p : l.p) - 22,
              right: 72 + i * 40,
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              props.onEdit();
              grabOffset.current = point(e).y - y(l.p);
              setDrag({ name: l.name, p: l.p });
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                const p = price(point(e).y - grabOffset.current);
                if (p !== undefined) setDrag({ name: l.name, p });
              }
            }}
            onPointerUp={(e) => {
              const p = price(point(e).y - grabOffset.current);
              if (
                e.currentTarget.hasPointerCapture(e.pointerId) &&
                p !== undefined
              )
                props.onDrag(l.name, p);
              setDrag(null);
              e.currentTarget.releasePointerCapture(e.pointerId);
            }}
            onPointerCancel={() => setDrag(null)}
          >
            <i style={{ background: l.color }} />
          </button>
        ))}
    </div>
  );
}
