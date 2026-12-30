const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const p = await b.newPage();
    let count = 0,
      frames = 0,
      ws = 0;
    await p.addInitScript(() => {
      const Native = window.WebSocket;
      window.WebSocket = class extends Native {
        constructor(...args) {
          super(...args);
          window.testSocket = this;
        }
      };
    });
    p.on("websocket", (w) => {
      ws++;
      w.on("framereceived", () => frames++);
    });
    p.on("request", (r) => {
      if (r.url().endsWith("/ticks")) count++;
    });
    p.on("pageerror", (e) => console.log(e.message.slice(0, 80)));
    await p.goto("http://127.0.0.1:3002/");
    await p.waitForFunction(() => window.testSocket?.readyState === 1);
    await p.waitForTimeout(1100);
    const before = count;
    await p.evaluate(() => window.testSocket.close());
    await p.waitForTimeout(2600);
    console.log({ ws, frames, before, count });
    if (!(ws >= 2 && frames >= 2 && count > before))
      throw Error("Failed recovery");
    console.log(
      await p.evaluate(async () => {
        const registration = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, reject) =>
            setTimeout(() => reject(Error("Service worker unavailable")), 8000),
          ),
        ]);
        return [
          registration.active.state,
          await caches.keys(),
          (await fetch("/manifest.webmanifest")).status,
        ];
      }),
    );
    await p.reload();
    await p.waitForTimeout(400);
    await p.context().setOffline(true);
    await p.reload({ waitUntil: "domcontentloaded" });
    console.log((await p.locator("body").innerText()).slice(0, 130));
  } finally {
    await b.close();
  }
})().catch((e) => console.log(e.message.slice(0, 170)));
