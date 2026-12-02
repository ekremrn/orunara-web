import { aftermath, type Page } from "./api";
import { type Bar } from "./engine";
import { evidence } from "./data";
import { last, type Attempt, type Frame } from "./records";

export type Swing = { favorable: number; adverse: number };

// Replays the recorded execution minutes between entry and exit and reports
// how far the position travelled in each direction, in R.
export async function positionSwing(attempt: Attempt, cache: Map<string, Page>): Promise<Swing | undefined> {
  const frame: Frame = last(attempt);
  const state = frame.state;
  const entry = state.fills[0],
    exit = state.fills.at(-1);
  if (!entry || !exit || !state.initialRisk) return undefined;
  const risk = Math.abs(entry.price - state.stop);
  if (!risk) return undefined;
  let bars: Bar[] = [];
  try {
    bars = await evidence(attempt, frame, cache);
  } catch {
    return undefined;
  }
  const live = bars.filter((b) => b.t >= entry.time && b.t <= exit.time);
  if (!live.length) return undefined;
  const side = state.side;
  const swing = (b: Bar) => (side === 1 ? b.h - entry.price : entry.price - b.l) / risk;
  const pullback = (b: Bar) => (side === 1 ? entry.price - b.l : b.h - entry.price) / risk;
  return {
    favorable: Math.max(0, ...live.map(swing)),
    adverse: Math.max(0, ...live.map(pullback)),
  };
}

// The true continuation after the scenario window: real minutes the desk
// never showed while the attempt was live.
export async function continuation(attempt: Attempt, limit = 1440): Promise<Page | undefined> {
  if (attempt.manifest.archiveEnd) return undefined;
  try {
    const page = await aftermath(attempt.manifest.scenario.id, attempt.manifest.scenario.end, limit);
    return page.bars.length ? page : undefined;
  } catch {
    return undefined;
  }
}
