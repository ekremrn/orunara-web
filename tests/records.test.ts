import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { openDB, deleteDB } from "idb";
import {
  active,
  all,
  archive,
  clearData,
  last,
  metrics,
  restore,
  save,
  seen,
  type Attempt,
} from "../src/records";
import { initial } from "../src/engine";
const page = {
  key: "wire-abc",
  next: 60,
  bars: [{ t: 0, o: 100, h: 100, l: 100, c: 100, v: 1 }],
};
function attempt(id: string): Attempt {
  return {
    id,
    version: 1,
    revision: 0,
    created: 1,
    status: "active",
    mode: "Arcade",
    entryInterval: "1m",
    manifest: {
      scenario: {
        id: "scenario" + id,
        episode: "episode" + id,
        style: "scalp",
        interval: "1m",
        volatility: "low",
        regime: "range",
        origin: "synthetic",
        anchor: 60,
        end: 43260,
        priceE8: "10000000000",
        historyStart: 0,
      },
      market: "crypto-spot",
      verifiedEnd: 43260,
      archiveEnd: true,
      rule: "ohlc-1",
    },
    minutes: [],
    events: [
      {
        state: initial(60, 100),
        action: "Open",
        baseAt: 60,
        drawings: [],
        interval: "1m",
        context: [page.key],
      },
    ],
  };
}
test("v1 migration reconstructs seen index", async () => {
  const old = await openDB("orunara", 1, {
    upgrade(db) {
      db.createObjectStore("attempts");
    },
  });
  await old.put("attempts", attempt("m"), "m");
  old.close();
  assert.deepEqual([...(await seen())], ["episodem"]);
  await clearData();
});
test("atomic revision, skip, conflicts and portable replay", async () => {
  await clearData();
  const a = await save(attempt("1"), [page]);
  assert.deepEqual(await active(), a);
  await assert.rejects(save({ ...a, revision: 0 }), /Another tab/);

  await save({ ...a, status: "skipped", finished: 2 });
  assert.equal(await active(), undefined);
  await save({ ...attempt("different"), manifest: a.manifest });
  const bundle = await archive();
  await clearData();
  assert.equal(await restore(bundle), 2);
  assert.equal(await restore(bundle), 0);
  const conflict = structuredClone(bundle);
  conflict.attempts[0].created = 999;
  await assert.rejects(restore(conflict), /conflicting content/);
  const broken = structuredClone(bundle);
  broken.chunks = [];
  await assert.rejects(restore(broken));
  assert.deepEqual((await all())[0], bundle.attempts[0]);
  await clearData();
});
test("tiny samples, no losses, flat trades and drawdown from zero", () => {
  assert.equal(metrics([]).n, 0);
  const as = [-2, 4, 0, -3, -2].map((r, i) => {
    const a = attempt(String(i));
    a.status = "trade";
    a.finished = i;
    Object.assign(last(a).state, { initialRisk: 1, gross: r, fees: 0 });
    return a;
  });
  const m = metrics(as);
  assert.equal(m.dd, 5);
  assert.equal(m.n, 5);
  assert.equal(m.win, 0.2);
  assert.equal(m.pf, 4 / 7);
  assert.equal(metrics([as[1]]).pf, null);
});

test("quota failure leaves the old cursor and revision committed", async () => {
  await clearData();
  const a = await save(attempt("quota"), [page]);
  const orig = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === "attempts")
      throw new DOMException("limit", "QuotaExceededError");
    return orig.apply(this, args);
  };
  try {
    await assert.rejects(
      save({
        ...a,
        events: [
          ...a.events,
          {
            ...last(a),
            action: "Advance",
            state: { ...last(a).state, time: 120 },
          },
        ],
      }),
      /storage is full/,
    );
  } finally {
    IDBObjectStore.prototype.put = orig;
  }
  assert.equal((await active())?.revision, a.revision);
  assert.equal(last((await active())!).state.time, 60);
  await clearData();
});

test("terminal execution pages survive replay and position excursions use frozen risk and fill boundaries", async () => {
  const { evidence } = await import("../src/data");
  const { positionSwing } = await import("../src/postmortem");
  const { place, minute, moveStop } = await import("../src/engine");
  const a = attempt("excursion");
  const first = last(a);
  const entry = place(first.state, { market: true, entry: 100, stop: 98, targets: [{ price: 106, share: 100 }] });
  const minuteBars = [
    { t: 60, o: 100, h: 102, l: 99, c: 101, v: 1 },
    { t: 120, o: 101, h: 104, l: 95, c: 103, v: 1 },
  ];
  const moved = moveStop(minute(entry, minuteBars[0]), 100);
  const closed = minute(moved, minuteBars[1]);
  a.minutes = ["terminal"];
  const pages = new Map([["terminal", { key: "terminal", next: 0, ranges: [], bars: minuteBars }]]);
  for (const state of [entry, moved, closed]) a.events.push({ ...first, state, context: [], interval: "1h" });
  const chart = await evidence(a, last(a), pages);
  assert.equal(chart.at(-1)?.c, 103);
  // The chosen path may visit the high before the stop, but never reaches 95 while live.
  const swing = await positionSwing(a, pages);
  assert.equal(swing?.adverse, 0.5);
  assert.equal(swing?.favorable, 2);
  last(a).interval = "1m";
  assert.deepEqual(await positionSwing(a, pages), swing);
});
