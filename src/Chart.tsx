import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
import type { ChartStepFrame } from "./chartStep";
import type { Drawing, Prefs } from "./records";
import { fillTime, indicators, utc } from "./data";
export type Level = {
  name: string;
  p: number;
  color: string;
  editable: boolean;
  share?: number;
};
type Props = {
  bars: Bar[];
  advancing: boolean;
  exit?: ChartStepFrame["exit"];
  multiple: number;
  interval: string;
  prefs: Prefs;
  state: State;
  levels: Level[];
  drawings: Drawing[];
  tool: string;
  onTap: (p: number, t: number) => void;
  nextTarget?: number;
  onCancelTarget?: (id: number) => void;
  onDeleteDrawing: (index: number) => void;
  onSplit: (id: number) => void;
  onDrag: (name: string, p: number) => void;
  readonly: boolean;
  onDrawing: (index: number, handle: number, p: number, t: number) => void;
  onOlder: () => void;
  onEdit: () => void;
};
const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 4 });
const up = "#54dca8",
  down = "#f17d89",
  brass = "#e6c98d";
function create(el: HTMLDivElement) {
  const chart = createChart(el, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: "#121b20" },
      textColor: "#aab7b8",
      fontFamily: "IBM Plex Mono, monospace",
      fontSize: 10,
      attributionLogo: false,
    },
    grid: { vertLines: { color: "#1b292f" }, horzLines: { color: "#213037" } },
    rightPriceScale: {
      borderColor: "#304047",
      scaleMargins: { top: 0.12, bottom: 0.18 },
    },
    timeScale: {
      borderColor: "#304047",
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
    [drawingDrag, setDrawingDrag] = useState<{
      i: number;
      j: number;
      p: number;
      t: number;
    } | null>(null),
    grabOffset = useRef(0),
    last = useRef({ first: 0, len: 0, iv: "" });
  const [notice, setNotice] = useState<{ text: string; price: number } | null>(
    null,
  );
  const [selected, setSelected] = useState<Drawing | null>(null);
  const selectedIndex = selected ? props.drawings.indexOf(selected) : -1;
  const drawingStart = useRef({ x: 0, y: 0 });
  const fillCount = useRef(props.state.fills.length);
  useEffect(() => {
    const fills = props.state.fills;
    const added = fills.slice(fillCount.current);
    fillCount.current = fills.length;
    const hit = added.filter((f) => f.kind === "target").at(-1);
    if (!hit || props.advancing) return;
    const id = hit.targetId ?? fills.filter((f) => f.kind === "target").length;
    setNotice({
      text:
        "TP " +
        id +
        " filled · " + percent.format(hit.qty) + " closed · " +
        percent.format(props.state.remaining) + " remaining",
      price: hit.price,
    });
  }, [props.state.fills, props.state.remaining, props.advancing]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(timer);
  }, [notice]);
  useLayoutEffect(() => {
    if (!el.current) return;
    const a = create(el.current);
    api.current = a;
    const host = el.current;
    // Let the chart handle pan and pinch. Only a completed single-finger tap places a point.
    let start: { x: number; y: number } | null = null;
    function placeAt(clientX: number, clientY: number) {
      const props = current.current;
      if (props.readonly) return;
      const bounds = host.getBoundingClientRect(),
        pane = a.chart.paneSize(0);
      const x = clientX - bounds.left,
        y = clientY - bounds.top;
      if (x < 0 || y < 0 || x >= pane.width || y >= pane.height) return;
      if (props.tool === "browse") {
        const py = (p: number) =>
          a.candle.priceToCoordinate(p * props.multiple);
        const px = (t: number) =>
          a.chart
            .timeScale()
            .timeToCoordinate(bucket(t, props.interval) as UTCTimestamp);
        const near = (x1: number, y1: number, x2: number, y2: number) => {
          const dx = x2 - x1,
            dy = y2 - y1;
          const along = Math.max(
            0,
            Math.min(
              1,
              ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1),
            ),
          );
          return Math.hypot(x - x1 - along * dx, y - y1 - along * dy) <= 10;
        };
        const hit = [...props.drawings].reverse().find((d) => {
          const [p, q] = d.points,
            y1 = py(p.p);
          if (y1 == null) return false;
          if (d.kind === "level") return Math.abs(y - y1) <= 10;
          if (!q) return false;
          const x1 = px(p.t),
            x2 = px(q.t),
            y2 = py(q.p);
          if (x1 == null || x2 == null || y2 == null) return false;
          if (near(x1, y1, x2, y2)) return true;
          const tp = py(p.p + 2 * (p.p - q.p));
          return (
            d.kind === "rr" &&
            ((tp != null && near(x1, tp, x2, tp)) ||
              (x >= Math.min(x1, x2) &&
                x <= Math.max(x1, x2) &&
                y >= Math.min(y1, y2) &&
                y <= Math.max(y1, y2)))
          );
        });
        setSelected(hit ?? null);
        if (hit) props.onEdit();
        return;
      }
      const price = a.candle.coordinateToPrice(y),
        time = a.chart.timeScale().coordinateToTime(x);
      if (price != null && time != null)
        props.onTap(price / props.multiple, Number(time));
    }
    function begin(e: PointerEvent) {
      start =
        !current.current.readonly &&
        (current.current.tool !== "browse" ||
          current.current.drawings.length > 0) &&
        e.isPrimary &&
        e.button === 0
          ? { x: e.clientX, y: e.clientY }
          : null;
    }
    function move(e: PointerEvent) {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 7)
        start = null;
    }
    function cancel() {
      start = null;
    }
    function end(e: PointerEvent) {
      if (e.pointerType === "touch") return;
      move(e);
      if (start) placeAt(e.clientX, e.clientY);
      cancel();
    }
    function touchEnd(e: TouchEvent) {
      const tap = e.changedTouches[0];
      if (
        start &&
        tap &&
        !e.touches.length &&
        Math.hypot(tap.clientX - start.x, tap.clientY - start.y) <= 7
      ) {
        if (e.cancelable) e.preventDefault();
        placeAt(tap.clientX, tap.clientY);
      }
      cancel();
    }
    host.addEventListener("pointerdown", begin, true);
    host.addEventListener("pointermove", move, true);
    host.addEventListener("pointercancel", cancel, true);
    host.addEventListener("pointerup", end, true);
    host.addEventListener("touchend", touchEnd, {
      capture: true,
      passive: false,
    });
    const sync = () => redraw((x) => x + 1);
    let frame = 0;
    const projection = {
      updateAllViews() {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(sync);
      },
    };
    a.candle.attachPrimitive(projection);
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
      host.removeEventListener("pointerdown", begin, true);
      host.removeEventListener("pointermove", move, true);
      host.removeEventListener("pointercancel", cancel, true);
      host.removeEventListener("pointerup", end, true);
      host.removeEventListener("touchend", touchEnd, true);
      a.candle.detachPrimitive(projection);
      cancelAnimationFrame(frame);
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
    const derived =
      p.showEMA || p.showRSI ? indicators(bars, p.ema, p.rsi) : [];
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
    if (bars.length) {
      const count = window.innerWidth < 600 ? 48 : 132;
      if (old.iv !== props.interval || !range || !old.len)
        a.chart.timeScale().setVisibleLogicalRange({
          from: bars.length - count,
          to: bars.length + 4,
        });
      else if (props.advancing && (range.to < bars.length - 1 || range.from > bars.length - 1)) {
        const right = bars.length + 4;
        a.chart.timeScale().setVisibleLogicalRange({ from: right - (range.to - range.from), to: right });
      } else if (bars[0].t < old.first) {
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
    if (props.advancing && bars.length) {
      const y = a.candle.priceToCoordinate(bars[bars.length - 1].c * m);
      if (y != null && (y < 4 || y > a.chart.paneSize(0).height - 4))
        a.candle.priceScale().setAutoScale(true);
    }
    redraw((x) => x + 1);
  }, [props.bars, props.interval, props.prefs, props.multiple, props.advancing]);
  const firstBar = props.bars[0]?.t ?? 0;
  useLayoutEffect(() => {
    const a = api.current;
    if (!a) return;
    // The held exit has its own marker at the exact execution price.
    const fills = props.exit ? props.state.fills.slice(0, -1) : props.state.fills;
    a.markers.setMarkers(
      fills
        .filter((f) => fillTime(f.time, props.interval) >= firstBar)
        .map((f) => ({
          time: fillTime(f.time, props.interval) as UTCTimestamp,
          position: f.kind === "entry" ? "belowBar" : "aboveBar",
          shape: f.kind === "entry" ? "arrowUp" : "circle",
          color: f.kind === "stop" ? down : brass,
          text: f.kind,
        })),
    );
  }, [firstBar, props.state.fills, props.interval, props.exit]);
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
  const pane = a?.chart.paneSize(0);
  const width = pane?.width ?? 0,
    height = pane?.height ?? 0;
  const levelY = (l: Level) => y(drag?.name === l.name ? drag.p : l.p);
  const tags: { left: number; cy: number; width: number }[] = [];
  const positioned = props.levels
    .filter((l) => l.editable)
    .map((l) => {
      const cy = levelY(l);
      const split = !!props.nextTarget && l.name.startsWith("TP ");
      const size =
        (split ? 123 : 92) +
        (props.onCancelTarget && l.share !== undefined ? 26 : 0);
      let left = width - size - 4;
      for (const tag of tags) {
        if (Math.abs(tag.cy - cy) < 28 && left + size > tag.left)
          left = tag.left - size - 4;
      }
      left = Math.max(0, left);
      tags.push({ left, cy, width: size });
      return { l, cy, left, split };
    });
  const hit = props.exit;
  const hitName = hit?.kind === "stop" ? "Stop loss hit" : "TP " + (hit?.targetId ?? 1) + " filled";
  const hitTone = hit?.kind === "stop" ? down : up;
  const view = a?.chart.timeScale().getVisibleRange();
  return (
    <div
      className="plot"
      ref={box}
      role="region"
      aria-label="Anonymous price chart"
      data-advancing={props.advancing || undefined}
      aria-description={
        view
          ? utc(Number(view.from)) + " to " + utc(Number(view.to))
          : undefined
      }
    >
      <div className="canvas" ref={el} />
      <svg className="overlay" aria-hidden="true" style={{ width, height }}>
        {props.drawings.map((d, i) => {
          const [p, q] = d.points.map((pt, j) =>
            drawingDrag?.i === i && drawingDrag.j === j ? drawingDrag : pt,
          );
          return d.kind === "level" ? (
            <line
              key={i}
              x1="0"
              x2={width}
              y1={y(p.p)}
              y2={y(p.p)}
              stroke={
                props.tool === "browse" && i === selectedIndex
                  ? "#ffffff"
                  : brass
              }
              strokeDasharray="7 4"
            />
          ) : q ? (
            <g key={i}>
              <line
                x1={x(p.t)}
                x2={x(q.t)}
                y1={y(p.p)}
                y2={y(q.p)}
                stroke={
                  props.tool === "browse" && i === selectedIndex
                    ? "#ffffff"
                    : brass
                }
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
                {l.share !== undefined
                  ? " · " + Number(l.share.toFixed(1)) + "%"
                  : ""}
              </text>
              {!l.editable && (
                <circle cx={width - 25} cy={cy} r="4" fill={l.color} />
              )}
            </g>
          );
        })}
        {hit && (
          <g className="execution-hit" stroke={hitTone}>
            <line x1={0} x2={width} y1={y(hit.price)} y2={y(hit.price)} strokeDasharray="4 4"/>
            <circle className="execution-dot" cx={x(hit.time - 60)} cy={y(hit.price)} r={5} strokeWidth={2} fill="#101819"/>
          </g>
        )}
      </svg>
      {hit && (
        <div role="status" className={"chart-exit " + hit.kind}>
          <strong>{hitName} · {(hit.price * props.multiple).toFixed(3)}</strong>
          <span>{percent.format(hit.qty)} closed · {percent.format(props.state.remaining)} remaining</span>
          <small>{hit.elapsedMinutes} min into the step · {utc(hit.time)}</small>
        </div>
      )}
      {props.tool === "browse" && !props.readonly && selectedIndex >= 0 && (
        <button
          className="drawing-delete"
          style={{
            top: 8,
            right: Math.max(0, (box.current?.clientWidth ?? width) - width) + 8,
          }}
          onClick={() => {
            props.onDeleteDrawing(selectedIndex);
            setSelected(null);
          }}
        >
          Delete selected drawing
        </button>
      )}
      {notice && !hit && (
        <div
          role="status"
          className="fill-notice"
          style={{
            top: Math.max(2, Math.min(height - 26, y(notice.price) - 30)),
          }}
        >
          {notice.text}
        </div>
      )}
      {!props.readonly &&
        props.tool === "browse" &&
        props.drawings.flatMap((d, i) =>
          d.points.map((pt, j) => (
            <button
              key={i + "-" + j}
              className="handle drawinghandle"
              aria-label={`Drag drawing ${i + 1} point ${j + 1}`}
              style={{
                top:
                  y(
                    drawingDrag?.i === i && drawingDrag.j === j
                      ? drawingDrag.p
                      : pt.p,
                  ) - 22,
                left:
                  x(
                    drawingDrag?.i === i && drawingDrag.j === j
                      ? drawingDrag.t
                      : pt.t,
                  ) - 22,
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drawingStart.current = point(e);
                props.onEdit();
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  const coord = point(e);
                  const p = price(coord.y),
                    t = a?.chart.timeScale().coordinateToTime(coord.x);
                  if (
                    p !== undefined &&
                    t != null &&
                    coord.y >= 0 &&
                    coord.y < height
                  )
                    setDrawingDrag({ i, j, p, t: Number(t) });
                }
              }}
              onPointerCancel={() => setDrawingDrag(null)}
              onPointerUp={(e) => {
                const coord = point(e),
                  p = price(coord.y),
                  t = a?.chart.timeScale().coordinateToTime(coord.x);
                setDrawingDrag(null);
                if (
                  Math.hypot(
                    coord.x - drawingStart.current.x,
                    coord.y - drawingStart.current.y,
                  ) < 5
                )
                  setSelected(d);
                else if (
                  p !== undefined &&
                  t != null &&
                  coord.y >= 0 &&
                  coord.y < height
                )
                  props.onDrawing(i, j, p, Number(t));
                e.currentTarget.releasePointerCapture(e.pointerId);
              }}
            >
              <i />
            </button>
          )),
        )}
      {props.tool === "browse" &&
        positioned.map(({ l, cy, left, split }) => (
          <div
            key={l.name}
            className="level-tag"
            style={{
              top: cy - 13,
              left,
              color: l.color,
              visibility: cy < 0 || cy >= height ? "hidden" : "visible",
            }}
          >
            {props.onCancelTarget && l.share !== undefined && (
              <button
                className="cancel-target"
                aria-label={"Cancel " + l.name}
                title={"Cancel " + l.name}
                onClick={() => props.onCancelTarget?.(Number(l.name.slice(3)))}
              >
                ×
              </button>
            )}
            <button
              aria-label={"Drag " + l.name}
              className="drag-label"
              title={
                l.share === undefined
                  ? l.name
                  : l.share.toFixed(1) + "% of position"
              }
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                props.onEdit();
                grabOffset.current = point(e).y - y(l.p);
                setDrag({ name: l.name, p: l.p });
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  const p = price(point(e).y - grabOffset.current);
                  if (p !== undefined && point(e).y >= 0 && point(e).y < height)
                    setDrag({ name: l.name, p });
                }
              }}
              onPointerUp={(e) => {
                const p = price(point(e).y - grabOffset.current);
                if (
                  e.currentTarget.hasPointerCapture(e.pointerId) &&
                  p !== undefined &&
                  point(e).y >= 0 &&
                  point(e).y < height
                )
                  props.onDrag(l.name, p);
                setDrag(null);
                e.currentTarget.releasePointerCapture(e.pointerId);
              }}
              onPointerCancel={() => setDrag(null)}
            >
              {l.name === "Stop" ? "SL" : l.name}{" "}
              <b key={l.p}>
                {(
                  (drag?.name === l.name ? drag.p : l.p) * props.multiple
                ).toFixed(3)}
              </b>
            </button>
            {split && (
              <button
                className="split"
                aria-label={"Add TP " + props.nextTarget + " from " + l.name}
                onClick={() => props.onSplit(Number(l.name.slice(3)))}
              >
                +
              </button>
            )}
          </div>
        ))}
    </div>
  );
}
