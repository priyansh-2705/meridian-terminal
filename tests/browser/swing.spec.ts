import { test, expect } from "@playwright/test";

test("ranks only eligible NSE stocks and keeps evidence separate from simulations", async ({
  page,
}) => {
  const asof = "2026-06-02";
  const aiCalls: string[] = [];
  await page.route("**/api/nse/**", async (route) => {
    const url = new URL(route.request().url());
    const symbol = url.searchParams.get("symbol");
    const key = url.pathname.split("/").pop();
    if (key === "universe")
      return route.fulfill({ json: { symbols: ["TCS", "M&M", "BAD"], asof } });
    if (key === "interpret") {
      aiCalls.push(route.request().postDataJSON().symbol);
      return route.fulfill({
        json: {
          supporting: "Strength observed",
          opposing: "High volatility",
          uncertainty: "Small sample",
        },
      });
    }
    if (key === "backtest") {
      const body = route.request().postDataJSON();
      expect(body.symbol).toBe("M&M");
      expect(body.asof).toBe(asof);
      return route.fulfill({
        json: {
          start: "2026-01-05",
          end: asof,
          net: -1.25,
          drawdown: 2,
          costs: 99,
          curve: [100000, 98750],
          warnings: ["Check sample size"],
          events: [],
          trades: [],
          wins: 0,
          assumptions: body,
        },
      });
    }
    if (symbol === "BAD")
      return route.fulfill({
        status: 422,
        json: { detail: "Too few sessions." },
      });
    const bull = symbol === "M&M";
    return route.fulfill({
      json: {
        symbol,
        asof,
        score: bull ? 60 : -60,
        trend: bull ? "Bullish" : "Bearish",
        pattern: bull ? "Breakout" : "Breakdown",
        close: 410,
        volume: 154000,
        atr: 5,
        closes: [390, 410],
        support: 390,
        resistance: 405,
        change: 1.3,
        macd: 2,
        signal: 1,
        rsi: 56,
        ema20: 394,
        ema50: 399,
        vwap: null,
        relative: 1.7,
        ai: true,
        facts: [{ points: 25, text: "Close is above EMA20." }],
        concerns: ["Unadjusted"],
      },
    });
  });
  await page.goto("/#swing-research");
  await expect(page.locator(".sw-meta")).toContainText("2 scored · 1 excluded");
  await expect(page.locator(".sw-row.sw-current")).toContainText("M&M");
  await expect(page.locator(".sw-page")).toContainText("Close is above EMA20.");
  await expect(page.locator(".replay-control")).toHaveCount(0);
  expect(aiCalls).toEqual([]);
  await page.getByText("Explain with AI").click();
  await expect(page.locator(".sw-ai")).toContainText("Strength observed");
  expect(aiCalls).toEqual(["M&M"]);
  await page.getByText("Risk & backtest").click();
  await expect(page.locator(".sw-sim")).toContainText("₹400.00");
  await page.getByText("Run NSE backtest").click();
  await expect(page.locator(".sw-results")).toContainText("-1.25%");
  await page.getByLabel("Capital (₹)").fill("50000");
  await expect(page.locator(".sw-results")).toHaveCount(0);
  await page.getByLabel("Filter shortlist").selectOption("Bearish");
  await expect(page.locator(".sw-focus h2")).toContainText("TCS");
  await page.getByText("Risk & backtest").click();
  await expect(page.locator(".sw-sim")).toContainText("No new long setup");
  await page.getByLabel("Research symbols").fill("m&m, m&m");
  await page.getByRole("button", { name: "Analyse", exact: true }).click();
  await expect(page.locator(".sw-meta")).toContainText("1/1 checked");
  await expect(page.locator(".sw-focus a")).toHaveAttribute(
    "href",
    "#nse-market?symbol=M%26M",
  );
});

if (process.env.NSE_SMOKE === "1")
  test("public NSE swing research and cost-aware backtest", async ({
    page,
  }, info) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/#swing-research");
    await expect(page.locator(".sw-meta")).toContainText("8/8 checked", {
      timeout: 75000,
    });
    await expect(page.locator(".sw-focus")).toBeVisible();
    await page.screenshot({ path: info.outputPath("swing-desktop.png") });
    await page.getByLabel("Research symbols").fill("RELIANCE");
    await page.getByRole("button", { name: "Analyse", exact: true }).click();
    await expect(page.locator(".sw-focus h2")).toContainText("RELIANCE", {
      timeout: 25000,
    });
    await page.getByText("Risk & backtest").click();
    await page.getByText("Run NSE backtest").click();
    await expect(page.locator(".sw-results")).toContainText("Net return", {
      timeout: 40000,
    });
    await page.locator(".sw-results").scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("swing-test.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.querySelector("main")!.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await page.getByText("Evidence", { exact: true }).click();
    await page.evaluate(() => document.querySelector("main")!.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath("swing-mobile.png") });
    expect(errors).toEqual([]);
  });
