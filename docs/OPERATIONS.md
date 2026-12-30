# Meridian operations

## Start once

In PowerShell in the meridian-upstox folder run `npm.cmd run phone:production`. This builds with the correct API port, starts the paper backend on loopback port 8002 and serves the dashboard on port 3002 over loopback and the detected Tailscale adapter. Keep the computer awake and connected with a valid Upstox token. No live brokerage order is sent.

The desktop URL is http://127.0.0.1:3002/. Use the printed Tailscale IP and port on your phone. Only allow trusted devices through tailnet access rules. The app assumes a single trusted user. Do not use Funnel or expose the app publicly.

On Windows, use `npm.cmd run phone:restart` for a quick restart with the existing production build. Keep that terminal open. To stop a background instance use `npm.cmd run phone:stop`. Both commands check the listening processes against this project's virtual environment and launcher. Restarting interrupts paper monitoring briefly. For frontend changes, stop first and then run `npm.cmd run phone:production` to rebuild.

## What to check before market open

Select **System health** (pulse icon near the bell). A healthy transport reads WebSocket. Outside session and zero live ticks are expected while closed. During market hours check feed age and recent trade times, the engine's last fresh evaluation, skipped symbols, backend request failures and any error text. Browser health measures its own round trip. Backend p95 covers the latest 200 FastAPI requests and excludes the direct Next chart and profile routes.

Closing a browser does not stop the paper engine. It checks approximately every 10 seconds in session, using the board and newer ticks for held stocks when available. Only timestamped quotes no more than 60 seconds old qualify. Today's entries use observed subsequent prices. Prior-day positions may use the session high and low, with the stop taking priority when order is ambiguous. Short-lived moves between checks can be missed. Exchange holidays beyond the bundled calendar and actual fills require independent validation. Existing paper history was preserved, including historical results from older versions.

The browser receives the initial tick set and subsequent changes over one socket. After interruptions it requests snapshots while reconnecting. Broker silence, a closed session and a lost browser connection are distinct. A visually fast cached chart does not imply a fresh quote.

## Optional Telegram alerts

Disabled by default. No messages are sent until configured. In Telegram create a bot with @BotFather, start a private chat with the bot and get that chat's numeric ID. Store values only in the private local .env file. Keep credentials out of screenshots, source control and chat. The account holder should be aware that enabling this sends paper symbols, levels, amounts and status to Telegram.

```dotenv
MERIDIAN_TELEGRAM=1
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
```

Restart the server. System health shows Ready when settings exist. This does not validate delivery. Entries, exits, feed interruptions and recovery are sent in the background. The summary uses recorded equity at the first enabled check after 15:30 IST on a day with a fresh market evaluation. It is not a broker statement. Queued messages may be lost on process shutdown, and retries can duplicate a message. Disable by setting MERIDIAN_TELEGRAM=0 and restarting.

## Optional private HTTPS for iPhone

This has not been activated. Review your tailnet access controls and certificate transparency implications first. Certificate issuance can make the machine DNS name public. Configure MagicDNS and HTTPS in Tailscale before activating. See https://tailscale.com/docs/features/tailscale-serve.

To read the device DNS name in PowerShell:

```powershell
$ts = 'C:\Program Files\Tailscale\tailscale.exe'
(& $ts status --json | ConvertFrom-Json).Self.DNSName.TrimEnd('.')
& $ts serve status
```

Set MERIDIAN_HTTPS_HOST in .env to exactly that DNS name without a scheme, trailing dot or port, then restart Meridian. If no other Serve mapping exists and you choose to enable private HTTPS, run:

```powershell
& $ts serve --bg http://127.0.0.1:3002
```

Open the HTTPS URL on your tailnet in Safari and choose Share → Add to Home Screen. Check the health panel after connecting. The installable app caches logos and an offline explanation only. No account data or prices are stored by the service worker. The previous plain HTTP phone link continues to work without app installation.

## Measurements

After a production build, with API 8002 running and port 3011 free, run `node scripts/benchmark.cjs` from the project folder. It launches a temporary web frontend and three fresh Chrome contexts. Results depend on market conditions and server-side caches. The mover test expects four gainers. See `scripts/check-recovery.cjs` for a temporary Chromium-only disconnect and offline test against port 3002.
