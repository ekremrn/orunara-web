import { aggregate, bucket, type Bar } from "./engine";
import { chunk, type Attempt, type Frame } from "./records";
import type { Page } from "./api";
export async function evidence(
  a: Attempt,
  f: Frame,
  memory: Map<string, Page>,
) {
  const get = async (k: string) => memory.get(k) || chunk(k);
  const history = (await Promise.all(f.context.map(get)))
    .flatMap((p) => p.bars)
    .sort((a, b) => a.t - b.t);
  const minutes = await recordedMinutes(a, f.baseAt, f.state.time, memory);
  return appendMinutes(history, minutes, f.interval, f.state.time);
}

export async function recordedMinutes(a: Attempt, from: number, to: number, memory: Map<string, Page>) {
  const minutes: Bar[] = [];
  let cursor = from;
  for (const key of a.minutes) {
    if (cursor >= to) break;
    const page = memory.get(key) || await chunk(key);
    if (page.bars[0]?.t >= to) break;
    for (const bar of page.bars) {
      if (bar.t >= cursor && bar.t < to) {
        minutes.push(bar);
        cursor = bar.t + 60;
      }
    }
  }
  return minutes;
}

export function appendMinutes(history: Bar[], minutes: Bar[], interval: string, until: number) {
  const extra = aggregate(minutes, interval, until);
  if (extra.length && history.at(-1)?.t === extra[0].t) {
    const h = history[history.length - 1],
      v = extra[0];
    extra[0] = {
      ...v,
      o: h.o,
      h: Math.max(h.h, v.h),
      l: Math.min(h.l, v.l),
      v: h.v + v.v,
    };
    return history.slice(0, -1).concat(extra);
  }
  return history.concat(extra);
}
export function indicators(bars: Bar[], ema: number, rsi: number) {
  let avg = 0,
    g = 0,
    l = 0;
  return bars.map((b, i) => {
    avg = i ? avg + (2 / (ema + 1)) * (b.c - avg) : b.c;
    const change = i ? b.c - bars[i - 1].c : 0;
    if (i <= rsi) {
      g += Math.max(change, 0) / rsi;
      l += Math.max(-change, 0) / rsi;
    } else {
      g = (g * (rsi - 1) + Math.max(change, 0)) / rsi;
      l = (l * (rsi - 1) + Math.max(-change, 0)) / rsi;
    }
    return {
      ema: i + 1 >= ema ? avg : undefined,
      rsi: i >= rsi ? (l ? 100 - 100 / (1 + g / l) : g ? 100 : 50) : undefined,
    };
  });
}
const utcFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export const utc = (t: number) =>
  utcFormat.format(new Date(t * 1000)).replace(" ", " · ") + " UTC";
export const fillTime = (t: number, interval: string) =>
  bucket(t - 60, interval);
