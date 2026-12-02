import { aftermath, type Page } from "./api";
import { simulateMinute } from "./engine";
import { recordedMinutes } from "./data";
import { last, type Attempt } from "./records";

export type Swing = { favorable: number; adverse: number };

// Replays the recorded execution minutes between entry and exit and reports
// how far the position travelled in each direction, in R.
export async function positionSwing(attempt: Attempt, cache: Map<string, Page>): Promise<Swing | undefined> {
  const state = last(attempt).state;
  const entry = state.fills[0], exit = state.fills.at(-1);
  if (!entry || !exit || !state.initialRisk) return undefined;
  let favorable = 0, adverse = 0;
  const observe = (price: number) => {
    const r = state.side * (price - entry.price) / state.initialRisk;
    favorable = Math.max(favorable, r);
    adverse = Math.max(adverse, -r);
  };
  // Fills generated within a minute are stamped at its close boundary.
  const from = Math.max(attempt.manifest.scenario.anchor, entry.time - 60);
  try {
    const bars = await recordedMinutes(attempt, from, exit.time, cache);
    if (bars.length !== (exit.time - from) / 60) return undefined;
    let index = 0, current = attempt.events[0].state;
    for (const bar of bars) {
      while (index + 1 < attempt.events.length && attempt.events[index + 1].state.time <= bar.t) {
        current = attempt.events[++index].state;
      }
      // Frames between decisions can span several unchanged minutes.
      current = simulateMinute({ ...current, time: bar.t }, bar, observe);
    }
  } catch {
    return undefined;
  }
  for (const fill of state.fills) observe(fill.price);
  return { favorable, adverse };
}

// The true continuation after the scenario window: real minutes the desk
// never showed while the attempt was live.
export async function continuation(attempt: Attempt, limit = 1440): Promise<Page | undefined> {
  if (attempt.manifest.archiveEnd && attempt.manifest.verifiedEnd <= attempt.manifest.scenario.end) return undefined;
  try {
    const page = await aftermath(attempt.manifest.scenario.id, attempt.manifest.scenario.end, limit);
    return page.bars.length ? page : undefined;
  } catch {
    return undefined;
  }
}
