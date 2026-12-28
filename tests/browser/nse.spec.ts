import { test, expect } from "@playwright/test";

test("NSE research separates delayed quotes, daily candles and errors from replay", async ({
  page,
}) => {
  const stamp = {
    source: "NSE CM Market MCP",
    asof: "2025-02-17T15:30:00+05:30",
    freshness: "Delayed",
  };
  const equity = {
    ...stamp,
    symbol: "M&M",
    price: 111.99,
    series: "EQ",
    pct: -2,
    volume: 1000,
    open: 115,
    high: 116,
    low: 110,
    previous: 114,
  };
  await page.route("**/api/nse/**", async (route) => {
    const url = new URL(route.request().url());
    const symbol = url.searchParams.get("symbol");
    const key = url.pathname.split("/").pop()!;
    if (symbol === "UNKNOWN")
      return route.fulfill({
        status: 404,
        json: { detail: "NSE symbol unavailable" },
      });
    const data: Record<string, unknown> = {
      indices: {
        ...stamp,
        indices: [
          {
            name: "NIFTY 50",
            price: 23000,
            pct: 1,
            change: 200,
            group: "broad",
          },
        ],
      },
      stock: { ...equity, symbol },
      history: {
        source: "NSE Bhavcopy MCP",
        asof: "2025-02-14",
        freshness: "End of day",
        symbol,
        bars: [
          {
            time: "2025-02-14",
            open: 112,
            high: 116,
            low: 110,
            close: 114,
            volume: 780,
          },
        ],
        actions: [{ date: "2025-02-14", purpose: "Dividend" }],
        largeMoves: [],
      },
      breadth: {
        source: "NSE Bhavcopy MCP",
        asof: "2025-02-14",
        freshness: "End of day",
        advances: 100,
        declines: 40,
        unchanged: 23,
      },
      movers: {
        gainers: { ...stamp, stocks: [] },
        losers: { ...stamp, stocks: [equity] },
      },
      equities: { ...stamp, stocks: [equity], capped: true },
    };
    await route.fulfill({ json: data[key] });
  });
  await page.goto("/");
  await page.getByTitle("Open delayed NSE data").click();
  await expect(page.locator(".nse-canvas canvas").first()).toBeVisible();
  await expect(page.locator(".nse-quote")).toContainText("Last published");
  await expect(page.locator(".nse-equity")).toContainText("Unadjusted");
  await expect(page.locator(".nse-actions")).toContainText("Dividend");
  await expect(page.locator(".replay-control")).toHaveCount(0);
  await expect(page.getByText("Paper order", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Equities", exact: true }).click();
  await expect(page.locator(".filterbar")).toContainText("500-row cap");
  await page.getByRole("button", { name: "M&M", exact: true }).click();
  await expect(page.locator(".nse-equity h2").first()).toHaveText("M&M");
  await page.getByLabel("Save to NSE watchlist").click();
  await page.reload();
  await expect(page.locator(".nse-saved")).toContainText("M&M");
  await page.getByLabel("NSE symbol", { exact: true }).fill("unknown");
  await page.getByRole("button", { name: "Look up" }).click();
  await expect(page.locator(".nse-equity .error")).toHaveCount(2);
  await expect(page.locator(".nse-quote, .nse-canvas")).toHaveCount(0);
});

if (process.env.NSE_SMOKE === "1")
  test("public NSE dashboard on desktop and mobile", async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", async (r) => {
      if (r.url().includes("/api/nse/") && !r.ok())
        console.log(r.url(), r.status(), await r.text());
    });
    await page.goto("/#nse-market");
    for (const selector of [
      ".nse-canvas canvas",
      ".nse-quote strong",
      ".nse-breadth",
      ".nse-movers button",
      ".nse-indices>div",
      ".nse-actions>div",
    ]) {
      await expect(page.locator(selector).first()).toBeVisible({
        timeout: 30000,
      });
    }
    await page.screenshot({ path: info.outputPath("nse-desktop.png") });
    const date = page.locator(".nse-ohlc span").first();
    const lastDay = await date.innerText();
    await page.locator(".nse-canvas").hover({ position: { x: 85, y: 115 } });
    await expect(date).not.toHaveText(lastDay);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel("NSE symbol", { exact: true }).fill("ambujacem");
    await page.getByRole("button", { name: "Look up" }).click();
    await expect(page.locator(".nse-equity h2").first()).toHaveText(
      "AMBUJACEM",
    );
    await expect(page.locator(".nse-canvas canvas").first()).toBeVisible({
      timeout: 20000,
    });
    await expect(page.locator(".nse-quote strong")).toBeVisible({
      timeout: 20000,
    });
    await page.screenshot({ path: info.outputPath("nse-mobile.png") });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.querySelector("main")!.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await page.getByRole("button", { name: "Equities", exact: true }).click();
    await page.getByLabel("Symbol prefix").fill("inf");
    await page.getByRole("button", { name: "Filter equities" }).click();
    await expect(page.locator(".nse-page tbody")).toContainText("INFY", {
      timeout: 20000,
    });
    expect(errors).toEqual([]);
  });
