import { test, expect, type Page } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  // Exercise the synthetic catalog through the same API on hosts that also contain private archives.
  await page.route("**/api/scenarios?*", async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("origin", "synthetic");
    await route.continue({ url: url.toString() });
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
test("fixture from first display through settlement, storage and read-only replay", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await button(page, "Play Random").click();
  await expect(page.locator(".clock")).toContainText("10:15 UTC");
  await button(page, "1h").click();
  await expect(button(page, "1h")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".clock")).toContainText("10:15 UTC");
  await button(page, "+1").click();
  await expect(page.locator(".clock")).toContainText("11:15 UTC");
  await button(page, "1m").click();
  await expect(button(page, "1m")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Setup").focus();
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
  await button(page, "+1").click();
  await expect(page.locator(".clock")).toContainText("11:16 UTC");
  const sl = page.getByLabel("Protective stop", { exact: true });
  await price(
    page,
    "Protective stop",
    Number((Number(await sl.inputValue()) - 0.05).toFixed(5)),
  );
  await button(page, "Close 50%").click();
  await expect(page.locator(".state")).toHaveText("partial");
  await page.reload();
  await page.getByRole("button", { name: /^Resume/ }).click();
  await expect(page.locator(".state")).toHaveText("partial");
  await button(page, "Finish").click();
  await button(page, "Finish now").click();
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
  await button(page, "My Stats").click();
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
  await button(page, "Play Random").click();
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
  await button(page, "Trend line").tap();
  await page.touchscreen.tap(cx - 20, cy);
  await page.touchscreen.tap(cx + 20, cy - 20);
  await expect
    .poll(async () => (await snapshot(page)).events.at(-1).drawings.length)
    .toBe(1);
  expect(await page.locator(".clock").textContent()).toBe(before);
  await button(page, "Setup").tap();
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
  await page.route("**/manifest", async (route) => {
    const response = await route.fetch(),
      body = await response.json();
    if (!extend) {
      body.verifiedEnd = body.scenario.anchor + 60;
      body.archiveEnd = false;
    }
    await route.fulfill({ response, json: body });
  });
  const tabTo = async (locator: ReturnType<Page["getByRole"]>) => {
    for (let i = 0; i < 100; i++) {
      if (await locator.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw Error("Control was unreachable by keyboard");
  };
  await page.goto("/");
  await tabTo(page.getByRole("button", { name: /^Practice Choose/ }));
  await page.keyboard.press("Enter");
  await tabTo(button(page, "Start practice"));
  await page.keyboard.press("Enter");
  await tabTo(button(page, "Setup"));
  await page.keyboard.press("Enter");
  await tabTo(button(page, "Confirm long setup"));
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
  await tabTo(button(page, "+1"));
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await snapshot(page)).events.at(-1).state.time)
    .toBe(before.events.at(-1).state.time + 60);
});
