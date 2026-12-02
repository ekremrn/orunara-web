import { test, expect, type Page } from "@playwright/test";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { CandlePageSchema, SessionSchema, type Manifest, type CandlePage } from "../../src/generated/candles_pb";

test.beforeEach(async ({ page }) => {
  // Exercise the synthetic catalog through the same API on hosts that also contain private archives.
  await page.route("**/api/scenarios/select?*", async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("origin", "synthetic");
    await route.continue({ url: url.toString() });
  });
  // These scenarios need the full desk; onboarding checks live in onboarding.spec.ts.
  await page.addInitScript(() => {
    localStorage.setItem("orunara.intro", "1");
    localStorage.setItem("orunara.coach", "1");
  });
});
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function price(p: Page, label: string, value: number) {
  const e = p.getByLabel(label, { exact: true });
  await e.fill(String(value));
  await e.press("Enter");
  await expect(e).toHaveValue(String(value));
}
async function snapshot(p: Page) {
  return p.evaluate(async () => {
    const { all } = await import("/src/records.ts");
    return (await all())[0];
  });
}
async function firstMinutePage(page: Page, make: (anchor: number, price: bigint, original: CandlePage, manifest: Manifest) => CandlePage) {
  await page.route("**/session", async route => {
    const response = await route.fetch();
    const session = fromBinary(SessionSchema, await response.body());
    session.minutes = make(Number(session.manifest!.anchor), session.manifest!.priceE8, session.minutes!, session.manifest!);
    await route.fulfill({ response, body: Buffer.from(toBinary(SessionSchema, session)) });
  });
}
test("correct entry before advancing and preserve independent studies", async ({page}) => {
  await page.goto("/");
  await button(page,"Open chart").click();
  await button(page,"Long").click();
  await button(page,"Short").click();
  await expect(button(page,"Short")).toHaveAttribute("aria-pressed","true");
  let state = (await snapshot(page)).events.at(-1).state;
  expect(state.side).toBe(-1);
  expect(state.fills).toHaveLength(1);
  await button(page,"Undo").click();
  await expect(page.locator(".state")).toHaveText("waiting");
  state = (await snapshot(page)).events.at(-1).state;
  expect(state.fees).toBe(0);
  expect(state.fills).toHaveLength(0);
  await button(page,"Long").dblclick();
  await button(page,"1m").click();
  await button(page,"Step 1 bar").click();
  await expect(button(page,"Undo")).toHaveCount(0);
  const original = await snapshot(page);
  await page.reload();
  await expect(page.locator(".clock")).toBeVisible();
  await button(page,"Workspace").click();
  await button(page,"Open chart").click();
  await expect(page.locator(".clock")).toBeVisible();
  const attempts = await page.evaluate(async () => (await import("/src/records.ts")).all());
  expect(attempts).toHaveLength(2);
  expect(attempts.find(a => a.id === original.id)).toEqual(original);
});
test("fixture from first display through settlement, storage and read-only replay", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await button(page, "Open chart").click();
  await expect(page.locator(".clock")).toContainText("10:15 UTC");
  await expect(page.locator(".scenario-window")).toContainText("Trade the next");
  await button(page, "1h").click();
  await expect(button(page, "1h")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".clock")).toContainText("10:15 UTC");
  await expect(button(page, "Step 1 bar")).toContainText("1h");
  await button(page, "Step 1 bar").click();
  await expect(page.locator(".clock")).toContainText("11:15 UTC");
  await expect(page.locator(".scenario-window")).toContainText("left");
  await button(page, "1m").click();
  await expect(button(page, "1m")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Order details").click();
  await button(page, "Plan long").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Stop level")).toBeVisible();
  await button(page, "Add target").click();
  await expect(page.getByLabel("Allocation 2 (%)")).toHaveValue("50");
  if (info.project.name === "phone") {
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.getByLabel("Target 2", { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await button(page, "Confirm long setup").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".state")).toHaveText("open");
  await button(page, "Step 1 bar").click();
  await expect(page.locator(".clock")).toContainText("11:16 UTC");
  await page.getByText("Position details", { exact: true }).click();
  const sl = page.getByLabel("Protective stop", { exact: true });
  await price(
    page,
    "Protective stop",
    Number((Number(await sl.inputValue()) - 0.05).toFixed(5)),
  );
  await button(page, "Close 50%").click();
  await expect(page.locator(".state")).toHaveText("partial");
  await page.reload();
  await expect(page.locator(".state")).toHaveText("partial");
  await button(page, "End session").click();
  await button(page, "Finish now").click();
  await expect(page.getByRole("dialog")).toContainText("Synthetic scenario");
  await button(page,"Review chart").click();
  await expect(button(page, "View replay")).toBeVisible();
  const final = await snapshot(page);
  expect(final.status).toBe("trade");
  expect(final.events.at(-1).state.fills.map((x) => x.kind)).toEqual([
    "entry",
    "manual",
    "settlement",
  ]);
  const settled = final.events.at(-1).state;
  const expected =
    (settled.price - settled.entry - (settled.entry + settled.price) * 0.0005) /
    settled.initialRisk;
  expect((settled.gross - settled.fees) / settled.initialRisk).toBeCloseTo(
    expected,
    10,
  );
  console.log(
    info.project.name,
    final.manifest.scenario.id,
    "net R",
    expected.toFixed(6),
  );
  await page.screenshot({
    path: test.info().outputPath("result.png"),
    fullPage: true,
  });
  await button(page, "History").click();
  await expect(
    page.getByText("Cumulative net R · 1 closed trades"),
  ).toBeVisible();
  await page.locator(".historyrow").click();
  await expect(page.getByText("READ-ONLY REPLAY")).toBeVisible();
  await button(page, "Next decision").click();
  expect((await snapshot(page)).revision).toBe(final.revision);
  expect(errors).toEqual([]);
});
test("draw, pan and drag levels by touch", async ({ page, context }, info) => {
  test.skip(info.project.name === "desktop");
  await page.goto("/");
  await button(page, "Open chart").click();
  await button(page, "1m").click();
  await expect(button(page, "1m")).toHaveAttribute("aria-pressed", "true");
  const box = (await page.locator(".plot").boundingBox())!,
    cx = box.x + box.width * 0.45,
    cy = box.y + box.height * 0.5,
    dev = await context.newCDPSession(page);
  async function touch(type: string, points: { x: number; y: number }[]) {
    await dev.send("Input.dispatchTouchEvent", {
      type: type as any,
      touchPoints: points,
    });
  }
  const before = await page.locator(".clock").textContent();
  const plot = page.getByRole("region", { name: "Anonymous price chart" });
  const view = await plot.getAttribute("aria-description");
  await touch("touchStart", [{ x: cx, y: cy }]);
  for (const offset of [8, 16, 24, 32, 40, 48]) {
    await touch("touchMove", [{ x: cx + offset, y: cy }]);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  await touch("touchEnd", []);
  await expect(plot).not.toHaveAttribute("aria-description", view!);
  const panned = await plot.getAttribute("aria-description");
  await touch("touchStart", [
    { x: cx - 20, y: cy },
    { x: cx + 20, y: cy },
  ]);
  await touch("touchMove", [
    { x: cx - 40, y: cy },
    { x: cx + 40, y: cy },
  ]);
  await touch("touchEnd", []);
  await expect(plot).not.toHaveAttribute("aria-description", panned!);
  if (await button(page,"Draw").isVisible()) await button(page,"Draw").click();
  await button(page, "Trend line").tap();
  await page.touchscreen.tap(cx - 20, cy);
  await page.touchscreen.tap(cx + 20, cy - 20);
  await expect
    .poll(async () => (await snapshot(page)).events.at(-1).drawings.length)
    .toBe(1);
  expect(await page.locator(".clock").textContent()).toBe(before);
  await button(page, "Order details").tap();
  await button(page, "Plan long").tap();
  const entry = Number(await page.getByLabel("Entry level").inputValue());
  await price(page, "Stop level", Number((entry - 0.08).toFixed(5)));
  await button(page, "Dismiss panel").tap();
  for (const name of ["Stop", "TP 1"]) {
    const handle = button(page, "Drag " + name);
    await expect(handle).toBeVisible();
    const b = (await handle.boundingBox())!,
      x = b.x + b.width / 2,
      y = b.y + b.height / 2;
    const prev = (await snapshot(page)).draft;
    await touch("touchStart", [{ x, y }]);
    await touch("touchMove", [{ x, y: y + 8 }]);
    await touch("touchEnd", []);
    await expect
      .poll(async () => JSON.stringify((await snapshot(page)).draft))
      .not.toBe(JSON.stringify(prev));
  }
  await page.screenshot({
    path: test.info().outputPath("touch-workspace.png"),
    fullPage: true,
  });
});

test("keyboard Practice setup pauses at a temporary gap and resumes after coverage extends", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop");
  let extend = false;
  await page.route(/\/api\/scenarios\/(select\?|[^/]+\/manifest$)/, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/select")) url.searchParams.set("origin","synthetic");
    const response = await route.fetch({url:url.toString()}),
      body = await response.json();
    if (!extend) {
      body.verifiedEnd = body.scenario.anchor + 60;
      body.archiveEnd = false;
    }
    await route.fulfill({ response, json: body });
  });
  await firstMinutePage(page, (_anchor, _price, original, manifest) => {
    manifest.verifiedEnd = manifest.anchor + 60n;
    manifest.archiveEnd = false;
    return create(CandlePageSchema, { ...original, bars: original.bars.slice(0, 1), nextCursor: 0n });
  });
  const tabTo = async (locator: ReturnType<Page["getByRole"]>) => {
    for (let i = 0; i < 100; i++) {
      if (await locator.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw Error("Control was unreachable by keyboard");
  };
  await page.goto("/");
  await tabTo(page.getByRole("button", { name: /^Choose conditions/ }));
  await page.keyboard.press("Enter");
  await tabTo(button(page, "Open filtered chart"));
  await page.keyboard.press("Enter");
  await expect(page.locator(".scenario-window")).toContainText("1m of verified data ahead");
  await expect(button(page, "+5")).toContainText("1m");
  await tabTo(button(page, "Long"));
  await page.keyboard.press("Enter");
  await expect(page.locator(".state")).toHaveText("open");
  await tabTo(button(page, "+5"));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText(
    "Continuous minute coverage ends",
  );
  const before = await snapshot(page);
  expect(before.events.at(-1).state.time).toBe(
    before.manifest.scenario.anchor + 60,
  );
  await tabTo(button(page, "+5"));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("temporary data gap");
  expect((await snapshot(page)).events.at(-1).state.time).toBe(
    before.events.at(-1).state.time,
  );
  extend = true;
  await button(page, "1m").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "1m")).toHaveAttribute("aria-pressed", "true");
  await tabTo(button(page, "Step 1 bar"));
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await snapshot(page)).events.at(-1).state.time)
    .toBe(before.events.at(-1).state.time + 60);
});

test("short entry splits and persists its target and rejects an invalid stop", async ({ page }) => {
  await page.goto("/");
  await button(page, "Open chart").click();
  await button(page, "Short").click();
  await expect(page.locator(".state")).toHaveText("open");
  const opened = (await snapshot(page)).events.at(-1).state;
  expect(opened.side).toBe(-1);
  expect(opened.stop).toBeCloseTo(opened.entry * 1.01);
  await button(page, "Add TP 2 from TP 1").click();
  await page.getByText("Position details", { exact: true }).click();
  await expect(page.getByLabel("TP 2 share (%)", {exact:true})).toHaveValue("50");
  await price(page, "TP 2 share (%)", 35);
  await expect(page.getByLabel("TP 1 share (%)", {exact:true})).toHaveValue("65");
  const stop = page.getByLabel("Protective stop",{exact:true});
  await stop.fill("90");
  await stop.press("Enter");
  await expect(stop).toHaveValue("101");
  await page.reload();
  await expect(button(page,"Drag TP 2")).toBeVisible();
});

test("price-axis zoom keeps the TP tag on its price", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await page.goto("/");
  await button(page, "Open chart").click();
  await button(page, "Long").click();
  const tag = button(page, "Drag TP 1");
  await expect(tag).toBeVisible();
  const box = (await page.locator(".plot").boundingBox())!;
  const line = page.locator(".overlay g").filter({hasText:"TP 1"}).locator("line");
  const before = Number(await line.getAttribute("y1"));
  const x = box.x + box.width - 15, y = box.y + box.height / 2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,y+110,{steps:12});
  await page.mouse.up();
  await expect.poll(async () => Math.abs(Number(await line.getAttribute("y1"))-before)).toBeGreaterThan(3);
  const after = (await tag.boundingBox())!;
  expect(Math.abs(after.y+after.height/2-box.y-Number(await line.getAttribute("y1")))).toBeLessThan(2);
  await expect(tag).toContainText("102.000");
});

test("editing a pending order freezes playback and preserves a manually set target", async ({page}, info) => {
  test.skip(info.project.name !== "desktop");
  await page.goto("/");
  await button(page, "Open chart").click();
  await button(page,"Order details").click();
  await button(page,"Plan long").click();
  await price(page,"Entry level",99.8);
  await price(page,"Target 1",104);
  await price(page,"Stop level",98.5);
  await expect(page.getByLabel("Target 1",{exact:true})).toHaveValue("104");
  await button(page,"Confirm long setup").click();
  await expect(page.locator(".state")).toHaveText("pending");
  await button(page,"Edit order").click();
  await expect(button(page,"Step 1 bar")).toBeDisabled();
  await button(page,"Dismiss panel").click();
  await expect(button(page,"Play market")).toBeDisabled();
  await button(page,"Edit draft").click();
  await button(page,"Discard draft").click();
  await expect(button(page,"Step 1 bar")).toBeEnabled();
});

test("RSI and pinch gestures cannot place a stop, a price tap finishes placement", async ({page,context}, info) => {
  test.skip(info.project.name !== "phone");
  await page.goto("/");
  await button(page,"Open chart").click();
  await button(page,"Indicator settings").tap();
  await page.getByLabel("Relative strength index",{exact:true}).check();
  await button(page,"Dismiss panel").tap();
  await button(page,"Order details").tap();
  await button(page,"Plan long").tap();
  await button(page,"Place on chart").tap();
  const plot = page.locator(".plot");
  const panes = plot.locator(".canvas tr");
  const pricePane = (await panes.first().boundingBox())!;
  const rsi = (await panes.nth(2).boundingBox())!;
  const x=pricePane.x+pricePane.width*.7, y=pricePane.y+pricePane.height*.65;
  const before=(await snapshot(page)).draft;
  await page.touchscreen.tap(x,rsi.y+rsi.height/2);
  await expect(page.locator(".hint")).toContainText("Tap the protective stop");
  const dev=await context.newCDPSession(page);
  for (const [type,d] of [["touchStart",15],["touchMove",35],["touchEnd",0]] as const) {
    await dev.send("Input.dispatchTouchEvent",{type,touchPoints:d?[{x:x-d,y,id:1},{x:x+d,y,id:2}]:[]});
  }
  expect((await snapshot(page)).draft).toEqual(before);
  await page.touchscreen.tap(x,y);
  await expect(page.getByLabel("Stop level")).toBeVisible();
  await expect(page.locator(".hint")).toHaveCount(0);
  expect((await snapshot(page)).draft.stop).not.toBe(before.stop);
});

test("cancel targets without exiting and delete an earlier chart drawing", async ({page,hasTouch}) => {
  const tap = (x: number,y: number) => hasTouch ? page.touchscreen.tap(x,y) : page.mouse.click(x,y);
  await page.goto("/");
  await button(page,"Open chart").click();
  await button(page,"Long").click();
  await button(page,"Add TP 2 from TP 1").click();
  await button(page,"Cancel TP 1").click();
  await expect(button(page,"Cancel TP 1")).toHaveCount(0);
  await expect(page.locator(".overlay")).toContainText("TP 2 · 100%");
  await button(page,"Cancel TP 2").click();
  await expect(button(page,"Add TP 1")).toBeVisible();
  const state = (await snapshot(page)).events.at(-1).state;
  expect(state.targets).toEqual([]);
  expect(state.remaining).toBe(1);
  expect(state.fills).toHaveLength(1);
  await button(page,"Add TP 1").click();
  await expect(button(page,"Cancel TP 1")).toBeVisible();
  for (const ratio of [.3,.7]) {
    if (await button(page,"Draw").isVisible()) await button(page,"Draw").click();
    await button(page,"Horizontal level").click();
    const box=(await page.locator(".plot").boundingBox())!;
    await tap(box.x+box.width*.35,box.y+box.height*ratio);
    await expect(page.locator(".hint")).toHaveCount(0);
  }
  await expect.poll(async()=>(await snapshot(page)).events.at(-1).drawings.length).toBe(2);
  const saved=(await snapshot(page)).events.at(-1).drawings;
  const box=(await page.locator(".plot").boundingBox())!;
  const y=Number(await page.locator(".overlay > line").first().getAttribute("y1"));
  await tap(box.x+box.width*.45,box.y+y);
  await button(page,"Delete selected drawing").click();
  await expect.poll(async()=>(await snapshot(page)).events.at(-1).drawings).toEqual(saved.slice(1));
});

test("trade card download matches the preview and reopens from history", async ({page}, info) => {
  await page.goto("/");
  await button(page,"Open chart").click();
  await button(page,"Short").click();
  await expect(page.locator(".state")).toHaveText("open");
  await button(page,"Close position").click();
  const dialog=page.getByRole("dialog");
  await expect(dialog).toContainText("Short");
  await expect(dialog).toContainText("-0.10% net");
  await expect(dialog.getByRole("img", { name: "Market continuation after the scenario window" })).toBeVisible();
  const finished = await snapshot(page);
  const entry = new Date(finished.events.at(-1).state.fills[0].time * 1000);
  await expect(dialog).toContainText(entry.toLocaleDateString("en-GB", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  }));
  await expect(dialog).toContainText(entry.toISOString().slice(11, 16) + " UTC");
  const link=dialog.getByRole("link",{name:"Download PNG"});
  await expect(link).toBeVisible();
  const preview=dialog.locator("img");
  await expect.poll(()=>preview.evaluate((img:HTMLImageElement)=>[img.naturalWidth,img.naturalHeight])).toEqual([1080,984]);
  const data=await preview.evaluate(async(img:HTMLImageElement)=>Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())));
  const wait=page.waitForEvent("download");
  await link.click();
  const download=await wait;
  expect(download.suggestedFilename()).toMatch(/^orunara-.*\.png$/);
  const stream=await download.createReadStream(), chunks: Buffer[]=[];
  for await(const chunk of stream!) chunks.push(chunk);
  const file=Buffer.concat(chunks);
  expect(file.subarray(0,8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(file.equals(Buffer.from(data))).toBe(true);
  await download.saveAs(info.outputPath("sample-trade.png"));
  await button(page,"Review chart").click();
  await button(page,"History").click();
  await page.locator(".historyrow").first().click();
  await button(page,"Trade card").click();
  await expect(link).toBeVisible();
  await dialog.getByRole("button", {name:"Next scenario"}).click();
  await expect(page.locator(".scenario-window")).toContainText("Trade the next");
  const current = await page.evaluate(async () => (await import("/src/records.ts")).active());
  expect(current.id).not.toBe(finished.id);
});

for (const outcome of ["stop", "target"] as const) {
  test(`4h step reveals the closing minute of a ${outcome} fill before its card`, async ({page}, info) => {
    const reducedMotion = outcome === "stop" && info.project.name === "tablet";
    await page.emulateMedia({ reducedMotion: reducedMotion ? "reduce" : "no-preference" });
    await firstMinutePage(page, (anchor, base) => {
      const bars = Array.from({length:32}, (_, i) => ({
        openUtcSeconds: BigInt(anchor + i * 60),
        openE8: base,
        highE8: i === 17 && outcome === "target" ? base * 103n / 100n : base,
        lowE8: i === 17 && outcome === "stop" ? base * 98n / 100n : base,
        closeE8: base, volumeE8: 1n,
      }));
      return create(CandlePageSchema, {
        bars, nextCursor: BigInt(anchor + bars.length * 60), fingerprint: "exit-moment-test",
      });
    });
    await page.goto("/");
    await button(page, "Open chart").click();
    await button(page, "4h").click();
    await expect(button(page, "4h")).toHaveAttribute("aria-pressed", "true");
    await button(page, "Long").click();
    await expect(page.locator(".state")).toHaveText("open");
    // Freeze the presentation clock so the automatic card cannot overtake
    // pointer checks on slower test devices. The simulation uses UTC bar times.
    if (!reducedMotion) {
      await page.clock.install();
      await page.clock.pauseAt(new Date(Date.now() + 60_000));
    }
    await button(page, "Play market").click();
    if (!reducedMotion) await page.clock.runFor(1000);
    const dialog = page.getByRole("dialog");
    const plot = page.getByRole("region", {name:"Anonymous price chart"});
    const hit = plot.getByRole("status");
    if (!reducedMotion) {
      await expect(plot).toHaveAttribute("data-advancing", "true");
      for (let i = 0; i < 40 && !(await plot.locator(".execution-hit").count()); i++)
        await page.clock.runFor(75);
      await expect(hit).toContainText(outcome === "stop" ? "Stop loss hit" : "TP 1 filled");
      await expect(hit).toContainText("18 min into the step");
      await expect(page.locator(".quote strong")).toHaveText(outcome === "stop" ? "99.000" : "102.000");
      const marker = plot.locator(".execution-dot");
      await expect(marker).toBeVisible();
      expect(Number(await marker.getAttribute("cy"))).toBeCloseTo(Number(await plot.locator(".execution-hit line").getAttribute("y1")), 3);
      await expect(dialog).toHaveCount(0);
      if (outcome === "target") await button(page, "Show trade card").click();
      else await page.clock.runFor(1400);
    }
    if (outcome === "stop") await button(page, "Session summary").click();
    await expect(dialog.getByRole("button", {name:"Next scenario"})).toBeVisible();
    await expect(plot.locator(".execution-hit")).toHaveCount(0);
    const settled = (await snapshot(page)).events.at(-1).state;
    expect(settled.fills.at(-1).kind).toBe(outcome);
    expect(settled.time).toBe((await snapshot(page)).manifest.scenario.anchor + 18 * 60);
    await button(page, "Review chart").click();
    await button(page, "Session summary").click();
    await expect(plot.locator(".execution-hit")).toHaveCount(0);
  });
}

test("a manual 4h step advances without animation when no exit is hit", async ({ page }) => {
  await page.goto("/");
  await button(page, "Open chart").click();
  await button(page, "4h").click();
  await expect(button(page, "4h")).toHaveAttribute("aria-pressed", "true");
  const opened = await snapshot(page);
  await button(page, "Step 1 bar").click();
  const plot = page.getByRole("region", {name:"Anonymous price chart"});
  await expect.poll(async () => (await snapshot(page)).revision).toBe(opened.revision + 1);
  await expect(plot).not.toHaveAttribute("data-advancing", "true");
  await expect(button(page, "Step 1 bar")).toBeEnabled();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const after = await snapshot(page);
  expect(after.events.at(-1).state.time).toBe(opened.manifest.scenario.anchor + 4 * 3600);
  expect(after.revision).toBe(opened.revision + 1);
});

test("TP1 pauses the chart with its share before TP2 and the final trade card", async ({page}, info) => {
  const separateSteps = info.project.name === "phone";
  await firstMinutePage(page, (anchor, base) => {
    const bars = [0, 1].map(i => ({
      openUtcSeconds: BigInt(anchor + i * 60), openE8: base, lowE8: base, closeE8: base,
      highE8: base * (separateSteps && i === 0 ? 1025n : 1040n) / 1000n, volumeE8: 1n,
    }));
    return create(CandlePageSchema, {
      bars, nextCursor: BigInt(anchor + 120), fingerprint: "split-target-step",
    });
  });
  await page.goto("/");
  await button(page, "Open chart").click();
  await button(page, "1m").click();
  await expect(button(page, "1m")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Long").click();
  await button(page, "Add TP 2 from TP 1").click();
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await button(page, "Play market").click();
  await page.clock.runFor(1000);
  const plot = page.getByRole("region", {name:"Anonymous price chart"});
  const hit = plot.locator(".chart-exit");
  const advanceTo = async (label: string) => {
    await expect(plot).toHaveAttribute("data-advancing", "true");
    for (let i = 0; i < 50 && !(await hit.filter({hasText:label}).count()); i++)
      await page.clock.runFor(75);
    await expect(hit).toContainText(label);
  };
  await advanceTo("TP 1 filled");
  await expect(hit).toContainText("50% closed · 50% remaining");
  await expect(page.locator(".state")).toHaveText("partial");
  await expect(button(page, "Show trade card")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if (separateSteps) {
    await page.clock.runFor(1400);
    await expect(button(page, "Step 1 bar")).toBeEnabled();
    await expect(page.locator(".state")).toHaveText("partial");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.clock.runFor(1000);
  }
  await advanceTo("TP 2 filled");
  await expect(hit).toContainText("50% closed · 0% remaining");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.clock.runFor(1400);
  await expect(button(page,"Continue watching")).toBeVisible();
  const revision = (await snapshot(page)).revision;
  await button(page,"Continue watching").click();
  await page.clock.runFor(2000);
  expect((await snapshot(page)).revision).toBe(revision);
});

test("chart backpressure keeps the open position and retries only after the delay", async ({ page }) => {
  await firstMinutePage(page, (_anchor, _price, original) =>
    create(CandlePageSchema, { ...original, bars: original.bars.slice(0, 1) }));
  let requests = 0;
  await page.route("**/minutes?*", async route => {
    requests++;
    if (requests === 1) {
      await route.fulfill({status: 503, headers: {"Retry-After": "5"}, json: {code: "chart_busy"}});
    } else {
      await route.continue();
    }
  });
  await page.goto("/");
  await button(page, "Open chart").click();
  await button(page, "15m").click();
  await button(page, "Long").click();
  await expect(page.locator(".state")).toHaveText("open");
  const before = await snapshot(page);
  await button(page, "Step 1 bar").click();
  await expect(page.getByRole("alert")).toContainText("seconds");
  await button(page, "Step 1 bar").click();
  expect(requests).toBe(1);
  expect((await snapshot(page)).revision).toBe(before.revision);
  await page.clock.install();
  await page.clock.fastForward(6000);
  await button(page, "Step 1 bar").click();
  await expect.poll(async () => (await snapshot(page)).revision).toBeGreaterThan(before.revision);
});

test("stale tabs cannot overwrite an entry and failed selection preserves the study", async ({page, context}, info) => {
  test.skip(info.project.name !== "desktop");
  await page.goto("/");
  await button(page, "Open chart").click();
  await expect(button(page, "Long")).toBeVisible();
  const second = await context.newPage();
  await second.goto(page.url());
  await second.locator(".recent-studies .historyrow").first().click();
  await expect(button(second, "Short")).toBeVisible();
  await button(page, "Long").click();
  await expect(button(page, "Undo")).toBeVisible();
  await button(second, "Short").click();
  await expect(second.getByRole("alert")).toContainText("Another tab");
  await second.close();
  const saved = await snapshot(page);
  await button(page, "Workspace").click();
  await page.route("**/api/scenarios/select?*", route => route.fulfill({
    status:503, json:{code:"catalog",message:"The data service is temporarily unavailable."}
  }));
  await button(page, "Open chart").click();
  await expect(page.getByRole("alert")).toContainText("unavailable");
  expect(await snapshot(page)).toEqual(saved);
});

test("opening warms one minute page and a manual step stops at a partial target", async ({page}, info) => {
  test.skip(info.project.name !== "desktop");
  let requests = 0;
  let manifestReads = 0;
  let sessionReads = 0;
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/manifest")) manifestReads++;
    if (path.endsWith("/minutes")) requests++;
  });
  await firstMinutePage(page, (anchor, price) => {
    sessionReads++;
    const bars = Array.from({length:240}, (_, i) => ({
      openUtcSeconds: BigInt(anchor + 60*i), openE8: price, closeE8: price,
      lowE8:price, highE8:i === 4 ? price*1025n/1000n : price, volumeE8:1n,
    }));
    return create(CandlePageSchema, {
      bars, nextCursor:BigInt(anchor + bars.length*60), fingerprint:"warm-step",
    });
  });
  await page.goto("/");
  await button(page,"Open chart").click();
  await expect.poll(() => sessionReads).toBe(1);
  await button(page,"4h").click();
  await button(page,"Long").click();
  await button(page,"Add TP 2 from TP 1").click();
  await button(page,"Step 1 bar").click();
  await expect(page.locator(".state")).toHaveText("partial");
  await expect(button(page,"Step 1 bar")).toBeEnabled();
  const study = await snapshot(page);
  expect(study.events.at(-1).state.time).toBe(study.manifest.scenario.anchor + 5*60);
  expect(manifestReads).toBe(0);
  expect(requests).toBe(0);
});
