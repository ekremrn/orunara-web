import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  // Exercise the synthetic catalog through the same API on hosts that also contain private archives.
  await page.route("**/api/scenarios/select?*", async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("origin", "synthetic");
    await route.continue({ url: url.toString() });
  });
});
const button = (page: import("@playwright/test").Page, name: string) =>
  page.getByRole("button", { name, exact: true });
test("the welcome banner greets a first visit once and stays dismissed", async ({ page }) => {
  await page.goto("/");
  const banner = page.locator(".intro-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("real market frozen just before the move");
  await button(page, "Got it").click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(banner).toHaveCount(0);
});
test("a first session shows the coach card and hides advanced tools until a position opens", async ({ page }) => {
  await page.goto("/");
  await button(page, "Got it").click();
  await button(page, "Open chart").click();
  const coach = page.locator(".coach");
  await expect(coach).toBeVisible();
  await expect(coach).toContainText("Read the chart");
  await expect(page.getByRole("button", { name: "Indicator settings" })).toHaveCount(0);
  await expect(page.locator(".draw-toggle")).toHaveCount(0);
  await expect(button(page, "+5")).toHaveCount(0);
  await expect(button(page, "Order details")).toHaveCount(0);
  await expect(button(page, "Long")).toBeVisible();
  await expect(button(page, "Step 1 bar")).toBeVisible();
  await coach.getByRole("button", { name: "Got it" }).click();
  await expect(coach).toHaveCount(0);
  await expect(page.locator(".draw-toggle")).toHaveCount(0);
  await button(page, "Long").click();
  await expect(page.locator(".draw-toggle")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Indicator settings" })).toBeVisible();
  await expect(button(page, "+5")).toBeVisible();
  await expect(button(page, "Undo")).toBeVisible();
});
test("onboarding marks survive a reload and never return mid-session", async ({ page }) => {
  await page.goto("/");
  await button(page, "Got it").click();
  await button(page, "Open chart").click();
  await page.locator(".coach").getByRole("button", { name: "Got it" }).click();
  await page.reload();
  await expect(page.locator(".clock")).toBeVisible();
  await expect(page.locator(".intro-banner")).toHaveCount(0);
  await expect(page.locator(".coach")).toHaveCount(0);
});
test("a browser with completed trades skips the guided experience entirely", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("orunara.intro", "1");
    localStorage.setItem("orunara.coach", "1");
  });
  await page.goto("/");
  await expect(page.locator(".intro-banner")).toHaveCount(0);
  await button(page, "Open chart").click();
  await expect(page.locator(".coach")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Indicator settings" })).toBeVisible();
  await expect(page.locator(".draw-toggle")).toHaveCount(1);
  await expect(button(page, "+5")).toBeVisible();
  await expect(button(page, "Order details")).toBeVisible();
});
