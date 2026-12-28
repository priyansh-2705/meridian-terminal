import { expect, test } from "@playwright/test";

test("market check compares a frozen price and clears errors on symbol change", async ({
  page,
}) => {
  await page.route("**/api/snapshot", async (route) => {
    const data = await (await route.fetch()).json();
    data.connections.upstox = true;
    data.source = "Upstox V2";
    data.quotes = [];
    data.freshness = "Unavailable";
    data.feedError = "No dashboard quotes";
    await route.fulfill({ json: data });
  });
  await page.route("**/api/upstox/board", (route) =>
    route.fulfill({
      json: {
        total: 2,
        processed: 2,
        completed: Math.floor(Date.now() / 1000),
        busy: false,
        rows: [
          {
            symbol: "INFY",
            price: 777,
            pct: -1.5,
            status: "Stale",
            series: "EQ",
            volume: 901,
            trade: 1700000000,
          },
        ],
      },
    }),
  );
  await page.route("**/api/upstox/quote?*", (route) => {
    const symbol = new URL(route.request().url()).searchParams.get("symbol");
    if (symbol === "INFY")
      return route.fulfill({ status: 401, json: { detail: "Token rejected" } });
    return route.fulfill({
      json: {
        symbol,
        exchange: "NSE",
        instrumentKey: "NSE_EQ|fixture",
        price: 1200.25,
        open: 1195,
        high: 1210,
        low: 1190,
        close: 1180,
        volume: 500,
        trade: null,
        retrieved: new Date().toISOString(),
        status: "Time unavailable",
      },
    });
  });
  await page.goto("/#market-check?symbol=RELIANCE");
  await expect(page.getByText("Time unavailable").first()).toBeVisible();
  await expect(page.getByText(/1 missing or rejected/)).toBeVisible();
  await page.getByRole("button", { name: "Capture price" }).click();
  await page.getByLabel(/Upstox app price/).fill("1200.25");
  await expect(page.getByText("Exact match")).toBeVisible();
  await page.getByLabel(/Upstox app price/).fill("1200");
  await expect(page.getByText("+₹0.25")).toBeVisible();
  await page.getByRole("link", { name: "INFY" }).last().click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Token rejected",
  );
  await expect(page.getByText("Exact match")).toHaveCount(0);
  await page.getByLabel("NSE trading symbol").fill("M&M");
  await page.getByRole("button", { name: "Check price" }).click();
  await expect(page.getByRole("heading", { name: "M&M · NSE" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 840 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelector("main")!.scrollWidth -
          document.querySelector("main")!.clientWidth,
      ),
    )
    .toBeLessThan(2);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page
    .getByRole("button", { name: "Market overview", exact: true })
    .click();
  await expect(page.getByText("NIFTY quote unavailable")).toBeVisible();
  await expect(page.getByText("Paper order")).toHaveCount(0);
});
