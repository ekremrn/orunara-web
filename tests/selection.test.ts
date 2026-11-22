import test from "node:test";
import assert from "node:assert/strict";
import { select } from "../src/api";
test("exhaust all pages and distinguish exhaustion from preparation and no matches", async () => {
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () =>
      Response.json(
        ++calls === 1
          ? { items: [{ episode: "old" }], next: "page2" }
          : { items: [{ episode: "new" }], next: "" },
      );
    assert.equal((await select(new Set(["old"]))).episode, "new");
    assert.equal(calls, 2);
    for (const [data, message] of [
      [{ items: [{ episode: "old" }] }, "completed all"],
      [{ items: [], eligible: 1 }, "No scenarios match"],
      [{ items: [], pending: 1 }, "being prepared"],
      [{ items: [], eligible: 0 }, "Insufficient"],
    ] as const) {
      globalThis.fetch = async () => Response.json(data);
      await assert.rejects(select(new Set(["old"])), new RegExp(message));
    }
    globalThis.fetch = async () => {
      throw Error("offline");
    };
    await assert.rejects(select(new Set()), /Cannot reach/);
  } finally {
    globalThis.fetch = original;
  }
});
