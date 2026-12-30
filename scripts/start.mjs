import { spawn, spawnSync } from "node:child_process";
import { createServer, connect } from "node:net";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
if (existsSync(".env")) process.loadEnvFile(".env");
const python =
  process.env.PYTHON_BIN ||
  path.join(
    root,
    ".venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
  );
if (!existsSync(python)) {
  console.error(
    "Create the project virtual environment and install backend/requirements.txt first.",
  );
  process.exit(1);
}
const pinned = process.argv.includes("--meridian-ports");
const apiPort = pinned ? "8002" : process.env.API_PORT || "8000",
  webPort = pinned ? "3002" : process.env.PORT || "3000";
// Fail before starting a duplicate trader or rebuilding a running server.
for (const port of [webPort, apiPort]) {
  await new Promise((resolve, reject) => {
    const check = createServer();
    check.once("error", (error) => {
      if (error.code !== "EADDRINUSE") return reject(error);
      console.error("Port " + port + " is already in use." +
        (pinned ? " Open http://127.0.0.1:3002 or use npm.cmd run phone:restart to restart this project's production instance." : " Check the running instance."));
      process.exit(1);
    });
    check.listen(Number(port), "127.0.0.1", () => check.close(resolve));
  });
}
const tailscaleMode = process.argv.includes("--tailscale");
function detectTailscaleIP() {
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (!name.toLowerCase().includes("tailscale")) continue;
    for (const addr of list || []) {
      if (addr.family === "IPv4" && !addr.internal) {
        const m = addr.address.match(/^100\.(\d{1,3})\./);
        if (m && Number(m[1]) >= 64 && Number(m[1]) <= 127) return addr.address;
      }
    }
  }
  return "";
}
const tailscaleIP = tailscaleMode ? detectTailscaleIP() : "";
const env = {
  ...process.env,
  API_PORT: apiPort,
  PORT: webPort,
  API_ORIGIN: "http://127.0.0.1:" + apiPort,
  NEXT_TELEMETRY_DISABLED: "1",
  MERIDIAN_DAILY_SCAN: process.env.MERIDIAN_DAILY_SCAN ?? "1",
  ...(tailscaleMode ? { ALLOW_TAILSCALE: "1", TAILSCALE_IP: tailscaleIP } : {}),
};
if (tailscaleMode) {
  console.log(
    tailscaleIP
      ? `Phone (Tailscale): http://${tailscaleIP}:${webPort}`
      : "Tailscale mode active (could not detect 100.64-127.x.x IP; check Tailscale app).",
  );
}
// Keep the dashboard off physical LAN interfaces. Only a local Tailscale
// adapter may forward to the loopback web server, including WS upgrades.
let relay;
if (process.argv.includes("--build")) {
  const build = spawnSync(
    process.execPath,
    ["node_modules/next/dist/bin/next", "build"],
    { env, stdio: "inherit", windowsHide: true },
  );
  if (build.status !== 0) process.exit(1);
}
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  relay?.close();
  for (const p of children) p.kill();
  process.exitCode = code;
}
function launch(program, args, waitForPrompt = false) {
  // Only the Python process may read keys typed into the Groww launch prompt.
  const web = program === process.execPath;
  const childEnv = { ...env };
  if (web) {
    delete childEnv.TELEGRAM_BOT_TOKEN;
    delete childEnv.TELEGRAM_CHAT_ID;
    delete childEnv.GROWW_API_KEY;
    delete childEnv.GROWW_API_SECRET;
    delete childEnv.GROWW_ACCESS_TOKEN;
    delete childEnv.UPSTOX_ANALYTICS_TOKEN;
    delete childEnv.GEMINI_API_KEY;
    delete childEnv.GROQ_API_KEY;
    delete childEnv.OPENAI_API_KEY;
  }
  const p = spawn(program, args, {
    env: childEnv,
    stdio: waitForPrompt ? ["inherit", "pipe", "inherit"] : "inherit",
    windowsHide: true,
  });
  children.push(p);
  if (waitForPrompt) {
    // The interactive launcher writes its first stdout line once both prompts are done.
    p.stdout.once("data", () => {
      if (!stopping) launchWeb();
    });
    p.stdout.pipe(process.stdout, { end: false });
  }
  p.on("error", (e) => {
    console.error(e.message);
    stop(1);
  });
  p.on("exit", (code) => stop(code ?? 0));
}
function launchWeb() {
  if (tailscaleIP) {
    relay = createServer((client) => {
      const local = connect({ host: "127.0.0.1", port: Number(webPort) });
      client.on("error", () => local.destroy());
      local.on("error", () => client.destroy());
      client.on("close", () => local.destroy());
      local.on("close", () => client.destroy());
      client.pipe(local).pipe(client);
    });
    relay.on("error", (e) =>
      console.warn("Private phone access unavailable", e.code),
    );
    relay.listen(Number(webPort), tailscaleIP);
  }
  launch(process.execPath, [
    "node_modules/next/dist/bin/next",
    process.argv.includes("--production") ? "start" : "dev",
    "-H",
    "127.0.0.1",
    "-p",
    webPort,
  ]);
}
if (process.argv.includes("--upstox")) {
  launch(python, ["-m", "backend.launch_upstox"], true);
} else if (process.argv.includes("--groww")) {
  const flags = process.argv.includes("--token") ? ["--token"] : [];
  launch(python, ["-m", "backend.launch_groww", ...flags], true);
} else {
  launch(python, [
    "-m",
    "uvicorn",
    "backend.api:app",
    "--host",
    "127.0.0.1",
    "--port",
    apiPort,
  ]);
  launchWeb();
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
