import { appendMinutes } from "./data";
import { exitStates, type Bar, type Fill, type State } from "./engine";

export type ChartStepFrame = {
  state: State;
  bars: Bar[];
  holdMs: number;
  exit?: Fill & { elapsedMinutes: number };
};

// Sample elapsed minutes in market time and include every execution boundary.
export function chartStep(history: Bar[], minutes: Bar[], interval: string, start: State, changes: State[], reducedMotion = false): ChartStepFrame[] {
  if (!minutes.length) return [];
  const count = minutes.length;
  const stops = new Set<number>();
  const samples = Math.min(16, count);
  for (let i = 1; i <= samples; i++) stops.add(Math.ceil(i * count / samples));
  for (const state of changes) {
    const stop = (state.time - start.time) / 60;
    stops.add(stop);
    // Build an execution minute from its opening and the ordered fills alone.
    if (stop > 1) stops.add(stop - 1);
  }
  const first = minutes[0];
  const opening = { ...first, h: first.o, l: first.o, c: first.o, v: 0 };
  const frames: ChartStepFrame[] = reducedMotion ? [] : [{
    state: { ...start, price: first.o },
    bars: appendMinutes(history, [opening], interval, first.t + 60),
    holdMs: 65,
  }];

  let bars = history, previous = 0, state = start, changeIndex = 0;
  for (const stop of [...stops].sort((a, b) => a - b)) {
    const batch = minutes.slice(previous, stop);
    const last = batch[batch.length - 1];
    const time = last.t + 60;
    const before = state;
    while (changeIndex < changes.length && changes[changeIndex].time <= time)
      state = changes[changeIndex++];
    const executions = before === state ? [] : exitStates(before, state);
    const prices = [last.o];
    const entry = state.fills[before.fills.length];
    if (entry?.kind === "entry") prices.push(entry.price);
    const priceBar = (c: number): Bar => ({
      ...last, h: Math.max(...prices, c), l: Math.min(...prices, c), c, v: 0,
    });
    let prior = before;
    for (const execution of executions) {
      const hit = execution.fills[execution.fills.length - 1];
      const from = prices[prices.length - 1];
      if (!reducedMotion && from !== hit.price) {
        for (const fraction of [0.25, 0.5, 0.75]) {
          frames.push({
            state: { ...prior, time: Math.max(prior.time, last.t), price: from },
            bars: appendMinutes(bars, [priceBar(from + (hit.price - from) * fraction)], interval, time),
            holdMs: 52,
          });
        }
      }
      if (!reducedMotion || execution.status !== "closed") {
        frames.push({
          state: { ...execution, price: hit.price },
          bars: appendMinutes(bars, [priceBar(hit.price)], interval, time),
          exit: { ...hit, elapsedMinutes: stop },
          holdMs: 1050,
        });
      }
      prices.push(hit.price);
      prior = execution;
    }
    if (state.status === "closed") break;
    // Resume with the authoritative full minute, including its volume once.
    bars = appendMinutes(bars, batch, interval, time);
    if (!reducedMotion) frames.push({ state: { ...state, time, price: last.c }, bars, holdMs: 52 });
    previous = stop;
  }
  return frames;
}
