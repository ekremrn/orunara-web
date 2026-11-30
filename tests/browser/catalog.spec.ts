import { test, expect } from "@playwright/test";
test("clamp a weekly Arcade step, exhaust unseen episodes, and restore replay on a clean origin", async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== "desktop");
  await page.route("**/api/scenarios/select?*", (route) => {
    const u = new URL(route.request().url());
    u.searchParams.set("origin", "synthetic");
    return route.continue({ url: u.toString() });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Play Random" }).click();
  await page.getByRole("button", { name: "1W", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "1W", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "+5", exact: true }).click();
  const next = page.getByRole("dialog").getByRole("button", { name: "Next scenario" });
  await expect(next).toBeVisible(
    { timeout: 45000 },
  );
  const first = await page.evaluate(async () => {
    const { all, last } = await import("/src/records.ts");
    const a = (await all())[0];
    return [a.manifest.scenario.end, last(a).state.time];
  });
  expect(first[0]).toBe(first[1]);
  const catalog = await (
    await page.request.get("/api/scenarios?origin=synthetic")
  ).json();
  const episodes = new Set(
    catalog.items.map((s: { episode: string }) => s.episode),
  ).size;
  for (let i = 1; i < episodes; i++) {
    await next.click();
    await page.getByRole("button", { name: "Finish", exact: true }).click();
    await page.getByRole("button", { name: "Finish now" }).click();
  }
  await next.click();
  await expect(page.getByRole("alert")).toContainText(
    "You've completed all currently available scenarios",
  );
  const data = await page.evaluate(async () => {
    const { archive } = await import("/src/records.ts");
    return archive();
  });
  const other = await browser.newContext();
  try {
    const p = await other.newPage();
    const otherOrigin = new URL(page.url());
    otherOrigin.hostname =
      otherOrigin.hostname === "localhost" ? "127.0.0.1" : "localhost";
    await p.goto(otherOrigin.origin);
    await p
      .getByRole("navigation")
      .getByRole("button", { name: "My Stats" })
      .click();
    const file = {
      name: "history.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    };
    await p.locator("input[type=file]").setInputFiles(file);
    await expect(p.getByRole("alert")).toContainText("Imported " + episodes);
    await p.locator("input[type=file]").setInputFiles(file);
    await expect(p.getByRole("alert")).toContainText("Imported 0");
    await p.route("**/api/**", (route) => route.abort());
    await p.locator(".historyrow").last().click();
    await expect(p.getByText("READ-ONLY REPLAY")).toBeVisible();
    await p.getByLabel("Replay decision").focus();
    await p.keyboard.press("End");
    await expect(p.locator(".ledger")).toContainText("Time budget reached");
  } finally {
    await other.close();
  }
});
test("private real segment reaches the chart and a settled attempt", async ({
  page,
}, info) => {
  test.skip(
    process.env.ORUNARA_REAL_CHECK !== "1" || info.project.name !== "desktop",
  );
  await page.route("**/api/scenarios/select?*", (route) => {
    const u = new URL(route.request().url());
    u.searchParams.set("origin", "real");
    return route.continue({ url: u.toString() });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Play Random" }).click();
  await expect(page.locator(".quote")).toContainText("HISTORICAL");
  await expect(page.locator(".quote strong")).toHaveText("100.000");
  const reveal = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/source"));
  await page.getByRole("button", { name: "Long", exact: true }).click();
  await expect(page.locator(".state")).toHaveText("open");
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await page.getByRole("button", { name: "Finish now" }).click();
  const source = await (await reveal).json();
  expect(source.origin).toBe("real");
  expect(source.symbol).toBeTruthy();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(source.symbol);
  await expect(dialog).toContainText("Historical market");
  await dialog.getByRole("button",{name:"Replay trade"}).click();
  await expect(page.getByText("READ-ONLY REPLAY")).toBeVisible();
});
