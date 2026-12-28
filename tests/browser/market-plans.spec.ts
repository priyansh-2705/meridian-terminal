import { expect, test } from "@playwright/test";

test("full market rankings, resizing, stock search and responsive screens", async ({
  page,
}) => {
  const issues: string[] = [];
  page.on("pageerror", (e) => issues.push(e.message));
  await page.route("**/api/snapshot", async (route) => {
    const data = await (await route.fetch()).json();
    data.connections.upstox = true;
    data.source = "Upstox V2";
    data.quotes = [];
    await route.fulfill({ json: data });
  });
  await page.route("**/api/upstox/plans", async (route) => {
    const b = route.request().postDataJSON(),
      now = Math.floor(Date.now() / 1000);
    const rows = ["buy", "sell"].map((side, i) => ({
      symbol: i ? "BEARSTOCK" : "BULLSTOCK",
      series: "EQ",
      price: 105,
      trade: now,
      score: i ? -75 : 73,
      pct: i ? -3 : 3,
      reason: null,
      average: 103,
      move: 3,
      premium: 1.5,
      rangePct: 90,
      turnover: 300000000,
      high: 106,
      low: 100,
      tick: 0.05,
      lot: 1,
      rank: 1,
      spread: null,
      plan: {
        side,
        entry: i ? 99.95 : 106.05,
        quantity: b.capital === 100000 ? 17 : 35,
        target: i ? 94 : 112,
        stop: i ? 102 : 104,
        gain: 80,
        loss: 36,
        value: 2000,
        cost: 2,
      },
    }));
    await route.fulfill({
      json: {
        rows: [
          ...rows,
          {
            symbol: "EXCLUDED",
            series: "EQ",
            trade: now,
            price: 15,
            reason: "Below price floor",
            score: null,
          },
        ],
        now,
        until: now + 3600,
        completed: now,
        total: 5,
        processed: 5,
        scored: 2,
        mode: "preview",
        session: "2026-12-24",
        busy: false,
        counts: { "Below price floor": 1 },
      },
    });
  });
  await page.goto("/#opportunities");
  await expect(page.getByText(/Closed market preview/)).toBeVisible();
  await expect(page.locator("article")).toHaveCount(2);
  await expect(page.locator("article").first()).toContainText("BULLSTOCK");
  await expect(page.locator("article").last()).toContainText("BEARSTOCK");
  await page.getByText("Why this stock?").first().click();
  await expect(page.getByText(/from open/).first()).toBeVisible();
  await page.getByLabel("Paper capital (₹)").fill("200000");
  await expect(page.locator("article")).toHaveCount(0);
  await page.getByRole("button", { name: "Apply limits" }).click();
  await expect(
    page.locator("tbody tr").first().getByText("35", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Sell · 1/ }).click();
  await expect(page.locator("tbody")).toContainText("BEARSTOCK");
  await page.getByLabel("Find a stock").fill("excluded");
  await expect(page.locator("tbody")).toContainText("Below price floor");
  await page.setViewportSize({ width: 390, height: 850 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelector("main")!.scrollWidth -
          document.querySelector("main")!.clientWidth,
      ),
    )
    .toBeLessThan(3);
  await page.goto("/#stock-scanner");
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await expect(page.getByLabel("Paper capital (₹)")).toHaveValue("200000");
  expect(issues).toEqual([]);
});
