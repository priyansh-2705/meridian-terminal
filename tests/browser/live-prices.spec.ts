import { expect, test } from "@playwright/test";
test("Upstox price ticks update in place, preserve levels and clear on connection loss", async ({
  page,
}) => {
  const times: number[] = [];
  let state = "Streaming",
    price = 105;
  await page.route("**/api/snapshot", async (route) => {
    const data = await (await route.fetch()).json();
    data.source = "Upstox V2";
    data.connections.upstox = true;
    await route.fulfill({ json: data });
  });
  await page.route("**/api/upstox/ticks", async (route) => {
    times.push(Date.now());
    await route.fulfill({
      json: {
        state,
        ticks:
          state === "Streaming" ? { RELIANCE: [price, Date.now(), 100] } : {},
      },
    });
  });
  await page.route("**/api/upstox/plans", async (route) => {
    const now = Math.floor(Date.now() / 1000);
    await route.fulfill({
      json: {
        session: "2026-12-28",
        mode: "intraday",
        now,
        until: now + 900,
        completed: now,
        total: 1,
        processed: 1,
        scored: 1,
        busy: false,
        counts: {},
        rows: [
          {
            symbol: "RELIANCE",
            trade: now - 20,
            series: "EQ",
            price: 101,
            pct: 1,
            reason: null,
            score: 83,
            rank: 1,
            rangePct: 95,
            turnover: 900000000,
            lot: 1,
            tick: 0.05,
            high: 109,
            low: 100,
            spread: 0.1,
            move: 2,
            premium: 1,
            plan: {
              side: "buy",
              entry: 109.05,
              quantity: 13,
              stop: 105.5,
              target: 117.65,
              value: 1417.65,
              cost: 2,
              loss: 48,
              gain: 100,
            },
          },
        ],
      },
    });
  });
  await page.goto("/#opportunities");
  const card = page.locator("article").first();
  await expect(card).toContainText("₹105.00");
  price = 110;
  await expect(card).toContainText("₹110.00", { timeout: 5000 });
  await expect(card).toContainText("At or past the trigger");
  await expect(card).toContainText("₹109.05");
  await expect(card).toContainText("₹105.50");
  await expect(card).toContainText("₹117.65");
  expect(times[1] - times[0]).toBeGreaterThan(1300);
  expect(times[1] - times[0]).toBeLessThan(3500);
  state = "Reconnecting";
  await expect(page.getByText(/Reconnecting · snapshot/)).toBeVisible();
  await expect(card).toContainText("₹101.00");
  await expect(card).not.toContainText("₹110.00");
});
