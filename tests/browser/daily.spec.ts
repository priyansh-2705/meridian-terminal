import { test, expect } from "@playwright/test";

test("daily plans size a paper entry, review an owned exit and explain a skip", async ({
  page,
}) => {
  const detail = {
    score: 80,
    close: 100,
    atr: 4,
    volume: 200000,
    pattern: "Breakout",
    closes: [95, 100],
    relative: 2,
    rsi: 62,
    facts: [{ points: 25, text: "Test trend" }],
  };
  const rows = [
    { symbol: "ABC", score: 90, reason: "", detail },
    {
      symbol: "XYZ",
      score: -80,
      reason: "",
      detail: { ...detail, score: -75 },
    },
    { symbol: "SKIP", score: null, reason: "No valid price" },
  ];
  await page.route("**/api/nse/daily*", (route) =>
    route.fulfill({
      json: {
        phase: "ready",
        deadline: "2099-12-24T09:15:00+05:30",
        report: {
          asof: "2026-12-24",
          finished: "2026-12-24T17:00:00",
          total: 3,
          checks: 2,
          rows,
        },
      },
    }),
  );
  await page.goto("/#daily-plans");
  await expect(page.locator(".dp-focus")).toContainText("₹101.00");
  await expect(page.locator(".dp-focus")).toContainText("₹93.00");
  await expect(page.locator(".dp-focus")).toContainText("₹117.00");
  await expect(page.locator(".dp-steps")).toContainText("60 shares");
  await page.getByLabel("Paper capital").fill("1000");
  await expect(page.locator(".dp-focus")).toContainText("zero shares");
  await page.getByText("Sell if held", { exact: false }).first().click();
  await expect(page.locator(".dp-focus")).toContainText("No sale is assumed");
  await page.getByLabel("Shares already held").fill("10");
  await expect(page.locator(".dp-focus")).toContainText("₹998.30");
  await page.locator(".dp-all summary").click();
  await page.getByLabel("Search all symbols").fill("skip");
  await expect(page.locator(".dp-all tbody tr")).toHaveCount(1);
  await expect(page.locator(".dp-all tbody")).toContainText("No valid price");
  await expect(page.locator(".replay-control")).toHaveCount(0);
});

if (process.env.NSE_SMOKE === "1")
  test("public daily scan and responsive plans", async ({ page }, info) => {
    test.setTimeout(240000);
    await page.goto("/#daily-plans");
    await expect(page.locator(".dp-counters")).toBeVisible({ timeout: 215000 });
    await expect(page.locator(".dp-all summary")).toContainText("symbols");
    await page.screenshot({ path: info.outputPath("daily-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: info.outputPath("daily-mobile.png") });
    expect(
      await page.evaluate(
        () => document.querySelector("main")!.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
  });
