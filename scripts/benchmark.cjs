const { chromium } = require("playwright"),
  { spawn } = require("child_process");
(async () => {
  const url = "http://127.0.0.1:3011";
  const web = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      "3011",
    ],
    {
      windowsHide: true,
      env: {
        ...process.env,
        API_ORIGIN: process.env.API_ORIGIN || "http://127.0.0.1:8002",
      },
    },
  );
  let b;
  try {
    await new Promise((resolve, reject) => {
      web.stdout.on("data", (v) => {
        if (v.toString().includes("Ready")) resolve();
      });
      web.on("exit", () => reject(Error("server exited")));
      setTimeout(() => reject(Error("boot")), 10000).unref();
    });
    b = await chromium.launch({ channel: "chrome", headless: true });
    for (let i = 0; i < 3; i++) {
      const p = await b.newPage({ viewport: { width: 1536, height: 1000 } });
      p.setDefaultTimeout(16000);
      p.on("pageerror", (e) => console.log(e.message.slice(0, 100)));
      const stamp = () => Math.round(performance.now() - start);
      let start = performance.now();
      await p.goto(url, { waitUntil: "domcontentloaded" });
      await p.locator(".quote-tile").first().waitFor();
      const cards = stamp();
      await p.locator(".movers").scrollIntoViewIfNeeded();
      await p.waitForFunction(
        () => document.querySelectorAll(".movers svg.spark").length >= 4,
      );
      const lines = stamp();
      start = performance.now();
      await p.locator(".quote-tile").first().click();
      await p.locator(".eq-plot svg[role=img]").waitFor();
      const stock = stamp();
      await p.waitForTimeout(900);
      console.log({
        cards,
        lines,
        stock,
        ...(await p.evaluate(() => {
          const a = performance
            .getEntriesByType("resource")
            .filter((x) => x.name.includes("/api/"));
          return {
            requests: a.length,
            kb: Math.round(a.reduce((s, x) => s + x.transferSize, 0) / 1024),
            board: a.filter((x) => x.name.endsWith("/board")).length,
          };
        })),
      });
      await p.close();
    }
  } finally {
    await b?.close();
    web.kill();
  }
})().catch((e) => {
  console.log(e.message.slice(0, 220));
  process.exitCode = 1;
});
