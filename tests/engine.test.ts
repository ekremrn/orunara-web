import test from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  minute,
  place,
  settle,
  close,
  realized,
  moveStop,
  setTargets,
  cancel,
  bucket,
  aggregate,
  type State,
  type Setup,
} from "../src/engine";
const base = () => initial(0, 100, 0.01);
const setup = (short = false): Setup => ({
  entry: 100,
  stop: short ? 102 : 98,
  market: true,
  tag: "",
  targets: [
    { price: short ? 98 : 102, share: 50 },
    { price: short ? 96 : 104, share: 50 },
  ],
});
const bar = (s: State, o: number, h: number, l: number, c: number) =>
  minute(s, { t: s.time, o, h, l, c, v: 1 });
test("golden example charges every fill and freezes initial cash risk", () => {
  let s = bar(place(base(), setup()), 100, 105, 99, 105);
  assert.equal(s.gross, 3);
  assert.equal(s.initialRisk, 2);
  assert.ok(Math.abs(s.fees - 0.1015) < 1e-12);
  assert.ok(Math.abs(realized(s) - 1.44925) < 1e-12);
  assert.equal(s.remaining, 0);
});
for (const side of [1, -1]) {
  const mirror = (p: number) => 100 + side * (p - 100);
  const walk = (s: State, o: number, h: number, l: number, c: number) =>
    bar(
      s,
      mirror(o),
      Math.max(mirror(h), mirror(l)),
      Math.min(mirror(h), mirror(l)),
      mirror(c),
    );
  test("gap, ambiguity and management " + side, () => {
    const s = place(base(), setup(side === -1));
    assert.equal(walk(s, 97, 106, 96, 100).fills.at(-1)?.price, mirror(97));
    let stopped = walk(s, 100, 105, 97, 100);
    assert.equal(stopped.fills[1].kind, "stop");
    assert.equal(stopped.notes.length, 1);
    const partial = walk(s, 100, 102.5, 99.5, 102);
    assert.equal(partial.remaining, 0.5);
    let managed = moveStop(partial, 100);
    managed = moveStop(managed, mirror(97));
    assert.equal(managed.initialRisk, 2);
    managed = setTargets(managed, [
      { price: mirror(106), share: 60 },
      { price: mirror(110), share: 40 },
    ]);
    managed = close(managed, 0.5);
    assert.equal(managed.remaining, 0.25);
    assert.equal(
      managed.targets.reduce((x, t) => x + t.qty, 0),
      0.25,
    );
    assert.equal(settle(managed).status, "closed");
    assert.throws(() => moveStop(partial, mirror(103)));
    assert.throws(() =>
      setTargets(partial, [{ price: mirror(100), share: 100 }]),
    );
  });
  for (const order of ["limit", "stop-entry"])
    test("pending " + order + " " + side, () => {
      const price = order === "limit" ? 99 : 101,
        plan = {
          market: false,
          tag: "",
          entry: mirror(price),
          stop: mirror(price - 2),
          targets: [{ price: mirror(price + 3), share: 100 }],
        };
      const s = place(base(), plan);
      assert.equal(s.order, order);
      assert.equal(s.fills.length, 0);
      assert.equal(cancel(s).status, "cancelled");
      assert.equal(settle(s).fills.length, 0);
      const gap = order === "limit" ? 98.5 : 101.5;
      const after = walk(s, gap, gap + 0.1, gap - 0.1, gap);
      assert.equal(after.entry, mirror(gap));
      assert.equal(after.initialRisk, Math.abs(mirror(gap) - plan.stop));
      assert.equal(
        walk(s, order === "limit" ? 96 : 105, 106, 95, 100).status,
        "cancelled",
      );
      const touched = walk(s, 100, 105, 96, 100);
      assert.equal(touched.fills[0].kind, "entry");
      assert.equal(touched.fills.at(-1)?.kind, "stop");
      assert.ok(touched.notes.length || order === "limit");
    });
}
test("invalid levels, fractions, future minutes and batches", () => {
  assert.throws(() => place(base(), { ...setup(), stop: 100 }));
  assert.throws(() =>
    place(base(), { ...setup(), targets: [{ price: 99, share: 100 }] }),
  );
  assert.throws(() => close(place(base(), setup()), -1));
  const s = place(base(), setup());
  assert.throws(() =>
    minute(s, { t: 60, o: 100, h: 102, l: 98, c: 101, v: 1 }),
  );
  const minutes = Array.from({ length: 5 }, (_, i) => ({
    t: 60 * i,
    o: 100,
    h: 101 + i,
    l: 99,
    c: 100,
    v: 1,
  }));
  let single = s;
  for (const b of minutes) single = minute(single, b);
  assert.deepEqual(minutes.reduce(minute, s), single);
  assert.throws(() => place(single, setup()));
});
test("UTC Sunday and Monday and partial weekly aggregation", () => {
  const monday = Date.UTC(2024, 0, 8) / 1000;
  assert.equal(bucket(monday, "1W"), monday);
  assert.equal(bucket(monday - 60, "1W"), monday - 604800);
  assert.equal(bucket(monday - 60, "1D"), monday - 86400);
  const minutes = [0, 1, 2].map((i) => ({
    t: monday + 60 * i,
    o: 100,
    h: i === 2 ? 200 : 105,
    l: 99,
    c: 101,
    v: 1,
  }));
  assert.equal(aggregate(minutes, "1W", monday + 120)[0].h, 105);
  assert.equal(aggregate(minutes, "1W", monday + 120)[0].v, 2);
});

test("an entry minute can revisit only the first target after its favorable extreme", () => {
  const s = place(base(), {
    market: false,
    entry: 99,
    stop: 98,
    tag: "",
    targets: [
      { price: 99.01, share: 50 },
      { price: 103, share: 50 },
    ],
  });
  const result = bar(s, 100, 104, 98.99, 99.005);
  assert.deepEqual(
    result.fills.map((f) => f.kind),
    ["entry", "target"],
  );
  assert.equal(result.remaining, 0.5);
  assert.equal(result.notes.length, 1);
});

test("a partial fill keeps the remaining target number through a manual close", () => {
  let s = place(base(), setup());
  s = bar(s, 100, 102.5, 99.5, 102);
  assert.equal(s.fills.at(-1)?.targetId, 1);
  assert.equal(s.targets[0].id, 2);
  assert.equal(close(s, 0.5).targets[0].id, 2);
  const legacy = {
    ...s,
    targets: s.targets.map(({ price, qty }) => ({ price, qty })),
  };
  assert.equal(close(legacy, 0.5).targets[0].id, 2);
});

test("cancel the last TP and keep the position open through its former target", () => {
  const start = place(base(),setup());
  const s = setTargets(start,[]);
  const rise = bar(s,100,105,99,104);
  assert.equal(rise.remaining,1);
  assert.equal(rise.stop,start.stop);
  assert.equal(rise.fills.length,1);
  const partial = close(rise,.5);
  assert.deepEqual(partial.targets,[]);
  const restored = setTargets(partial,[{id:1,price:106,share:100}]);
  assert.equal(restored.targets[0].qty,.5);
  assert.equal(bar(s,100,101,97,99).fills.at(-1)?.kind,"stop");
});
