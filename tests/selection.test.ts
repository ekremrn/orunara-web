import test from "node:test";
import assert from "node:assert/strict";
import { select } from "../src/api";
test("send seen episodes and practice filters in one selection request", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (input, options) => {
      calls++;
      const url = new URL(String(input), "http://fixture");
      assert.equal(url.pathname, "/api/scenarios/select");
      assert.equal(url.searchParams.get("style"), "scalp");
      assert.equal(url.searchParams.has("interval"), false);
      assert.equal(options?.method, "POST");
      assert.deepEqual(JSON.parse(String(options.body)), ["old"]);
      return calls === 1 ? Response.json({ episode: "new" }) :
        Response.json({ message: "You've completed all currently available scenarios" }, {status: 404});
    };
    const pick = () => select(new Set(["old"]), { style: "scalp", interval: "5m", volatility: "", regime: "" });
    assert.equal((await pick()).episode, "new");
    await assert.rejects(pick(), /completed all/);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = original;
  }
});
