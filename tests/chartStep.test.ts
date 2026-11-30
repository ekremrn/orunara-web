import test from "node:test";
import assert from "node:assert/strict";
import { chartStep } from "../src/chartStep";
import { initial, place, minute, type Bar } from "../src/engine";

test("a step extends the current four-hour candle and opens the next without duplicating volume", () => {
  const start = initial(14340, 101);
  const history = [{ t: 0, o: 95, h: 110, l: 92, c: 101, v: 150 }];
  const minutes: Bar[] = [
    { t: 14340, o: 101, h: 103, l: 100, c: 102, v: 6 },
    { t: 14400, o: 102, h: 115, l: 99, c: 114, v: 7 },
  ];
  const frames = chartStep(history, minutes, "4h", start, []);
  assert.deepEqual(frames[1].bars, [{ t: 0, o: 95, h: 110, l: 92, c: 102, v: 156 }]);
  assert.deepEqual(frames.at(-1)!.bars, [...frames[1].bars, minutes[1]]);
  assert.equal(frames[0].bars[0].v, 150);
  assert.equal(history[0].c, 101);
});

test("the stop frame ends at execution and review keeps the full closing minute", () => {
  const start = place(initial(0, 100), {
    market: true, entry: 100, stop: 99, targets: [{price: 104, share: 100}], tag: "",
  });
  const bar = { t: 0, o: 100, h: 103, l: 98, c: 102, v: 7 };
  const settled = minute(start, bar);
  const frames = chartStep([], [bar], "4h", start, [settled]);
  const final = frames.at(-1)!;
  assert.equal(final.exit?.price, 99);
  assert.deepEqual(final.bars[0], { t: 0, o: 100, h: 100, l: 99, c: 99, v: 0 });
  assert.ok(frames.some(f => f.bars[0].c > 99 && f.bars[0].c < 100 && !f.exit));
  assert.equal(settled.price, 102);
  const gap = { ...bar, o: 98 };
  const gapFrames = chartStep([], [gap], "4h", start, [minute(start, gap)]);
  assert.equal(gapFrames.length, 2);
  assert.equal(gapFrames[1].exit?.price, 98);
});

test("same-minute targets pause in execution order with their own quantities and balances", () => {
  for (const side of [1, -1]) {
    const start = place(initial(0, 100), {
      market: true, entry: 100, stop: 100 - side, tag: "",
      targets: [{price: 100 + 2 * side, share: 35}, {price: 100 + 3 * side, share: 65}],
    });
    const bar = { t: 0, o: 100, h: side > 0 ? 104 : 100, l: side > 0 ? 100 : 96, c: 100, v: 5 };
    const settled = minute(start, bar);
    const holds = chartStep([], [bar], "1m", start, [settled]).filter(f => f.exit);
    assert.deepEqual(holds.map(f => [f.exit!.targetId, f.exit!.qty, f.state.remaining, f.state.status]),
      [[1, .35, .65, "partial"], [2, .65, 0, "closed"]]);
    assert.deepEqual(holds.map(f => f.bars[0].c), [100 + 2 * side, 100 + 3 * side]);
    assert.deepEqual(holds[0].state.fills.map(f => f.kind), ["entry", "target"]);
    assert.deepEqual(holds[0].state.targets.map(t => t.id), [2]);
    assert.equal(holds[0].state.gross, .35 * 2);
    assert.deepEqual(holds[1].state.fills, settled.fills);
    const reduced = chartStep([], [bar], "1m", start, [settled], true);
    assert.deepEqual(reduced.map(f => f.exit?.targetId), [1]);
  }
});

test("a partial target resumes the remaining position and consumes the full minute once", () => {
  const start = place(initial(0, 100), {
    market: true, entry: 100, stop: 98, tag: "",
    targets: [{price: 101, share: 25}, {price: 103, share: 75}],
  });
  const bars = [
    {t: 0, o: 100, h: 102, l: 100, c: 101.5, v: 7},
    {t: 60, o: 101.5, h: 102, l: 101, c: 101.75, v: 3},
  ];
  const partial = minute(start, bars[0]);
  const frames = chartStep([], bars, "4h", start, [partial]);
  assert.equal(frames.find(f => f.exit)?.bars[0].c, 101);
  const resumed = frames.at(-1)!;
  assert.equal(resumed.state.remaining, .75);
  assert.deepEqual(resumed.bars[0], {t: 0, o: 100, h: 102, l: 100, c: 101.75, v: 10});
  assert.equal(resumed.state.time, 120);
});
