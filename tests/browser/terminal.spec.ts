import { expect, test } from "@playwright/test";

test("Groww quote is on demand and separate from replay", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/snapshot", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.connections.groww = true;
    await route.fulfill({ json: data });
  });
  await page.route("**/api/connections/groww/*", async (route) => {
    calls++;
    await route.fulfill({
      json: {
        source: "Groww",
        exchange: "NSE",
        symbol: "RELIANCE",
        price: 123.45,
        volume: 310,
        changePct: 0,
        lastTradeMs: 1700000000000,
        fetchedMs: 1700000100000,
        freshness: "Stale",
      },
    });
  });
  await page.goto("/#connections");
  const section = page.getByRole("region", { name: "Groww quotes" });
  await expect(section.getByText("Credentials loaded")).toBeVisible();
  expect(calls).toBe(0);
  await section.getByRole("button", { name: "Check Groww quote" }).click();
  await expect(section.getByRole("status")).toContainText("123.45");
  await expect(section.getByRole("status")).toContainText("Stale");
  await section.getByLabel("Groww instrument").selectOption("INFY");
  await expect(section.getByRole("status")).toHaveCount(0);
  expect(calls).toBe(1);
});

test("compares instruments, reviews hypotheses and imports a sourced release", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTitle("Compare charts").click();
  await expect(page.locator("dialog .chart-canvas")).toHaveCount(2);
  await page.getByLabel("Comparison instrument 2").selectOption("INFY");
  await expect(page.locator("dialog .instrument-name").last()).toHaveText(
    "INFY",
  );
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("button", { name: "Pre-market brief", exact: true })
    .click();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  await page
    .getByRole("button", { name: "News intelligence", exact: true })
    .click();
  await page.getByRole("button", { name: "Load historical release" }).click();
  await expect(
    page.getByRole("link", { name: /wholesale inflation/ }),
  ).toHaveAttribute("href", /pib.gov.in/);
});

test("market overview, chart controls and instrument search", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.locator(".chart-canvas canvas").first()).toBeVisible();
  await expect(page.locator(".index-card")).toHaveCount(4);
  await expect(page.locator("footer")).toContainText("Connected");
  await page.screenshot({ path: info.outputPath("overview-desktop.png") });
  await page.getByRole("button", { name: "5m", exact: true }).click();
  await page.getByRole("button", { name: "Indicators", exact: true }).click();
  await page.getByRole("button", { name: "SMA 20", exact: true }).click();
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search pages or instruments…").fill("AMBUJACEM");
  await page.locator("dialog .result-list button").click();
  await expect(page.locator(".instrument-name")).toHaveText("AMBUJACEM");
  expect(errors).toEqual([]);
});

test("paper order fills on next replay minute", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Paper order", exact: true }).click();
  await page.getByRole("button", { name: "Submit paper order" }).click();
  await expect(page.getByRole("dialog")).toContainText("Order queued");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Advance replay one minute" }).click();
  await page
    .getByRole("button", { name: "Paper portfolio", exact: true })
    .click();
  await expect(page.locator("table")).toContainText("RELIANCE");
  await page
    .getByRole("button", { name: "Order history", exact: true })
    .click();
  await expect(page.locator("table")).toContainText("Filled");
});

test("backtest, scanner and persisted layout", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Strategy lab", exact: true }).click();
  await page.getByRole("button", { name: "Run backtest", exact: true }).click();
  await expect(page.getByText("Max drawdown", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Stock scanner", exact: true })
    .click();
  await page.getByPlaceholder("Filter symbols…").fill("HDFC");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Market overview", exact: true })
    .click();
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await page.getByRole("switch", { name: "Sector heatmap" }).click();
  await page.getByRole("button", { name: "Save layout" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".watch-table")).toBeVisible();
  await expect(page.locator(".heat-panel")).toHaveCount(0);
});

test("mobile navigation and horizontal fit", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".chart-canvas canvas").first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({ path: info.outputPath("overview-mobile.png") });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "Trading copilot" }).click();
  await page
    .getByRole("button", { name: "What is my portfolio risk?" })
    .click();
  await expect(page.locator(".chat")).toContainText("Paper equity");
});
