# Dialog Router Data

Read Dialog data balances from a protected Cloudflare Worker, view incoming email in a browser, and print usage on an ESP32 Serial Monitor.

The Worker signs in to MyDialog using an email OTP, stores the login session in Cloudflare D1, and returns remaining data, package totals, and expiry information as plain text.

## Features

- MyDialog data usage at `/usage`, with session reuse and email OTP login when needed.
- Password-protected web inbox with recipient filtering and a three-second refresh interval.
- Separate device credentials that grant access only to `/usage`.
- ESP32 sketch that fetches usage at startup and every 15 minutes.
- Local `.env` deployment settings, separate runtime secrets, and commit-safe examples.

## Screenshots

### ESP32 Serial Monitor

![Dialog package balances in the Arduino IDE Serial Monitor](docs/images/esp32-serial-monitor.png)

The screenshot shows an earlier output format. The current sketch uses **115200 baud** and labels the balance **Remaining**.

### Cloudflare email trigger

![Cloudflare Email Routing trigger with the example address mydialog@example.com](docs/images/cloudflare-email-trigger.png)

The email address in this image has been replaced with `mydialog@example.com`. Use your own routed address during setup.

## How it works

```mermaid
flowchart TD
    Mail[Incoming email / MyDialog OTP] --> Routing[Cloudflare Email Routing]
    Routing --> Worker[Worker email handler]
    Worker --> Inbox[Inbox Durable Object: last 50 emails in memory]
    Worker --> DB[(D1: OTP and session cookies)]
    Browser[Browser: me + ACCESS_KEY] --> HTTP[Worker HTTP handler]
    ESP[ESP32: esp32 + DEVICE_KEY] --> HTTP
    HTTP --> Inbox
    HTTP --> Dialog[MyDialog login and usage API]
    Dialog <--> DB
```

Usage is fetched on demand. There is no cron job; the ESP32 provides its own polling schedule.

## Project structure

```text
.
├── src/
│   ├── index.js                   # Email handler, authentication, inbox UI and routing
│   └── mydialog.js                # Dialog login, cookies, OTP storage and usage formatting
├── Device/esp32_usage/
│   ├── esp32_usage.ino            # Wi-Fi client and usage polling
│   ├── config.example.h          # Public device configuration example
│   ├── config.h                  # Private device settings (ignored)
│   └── .gitignore
├── scripts/configure.mjs          # Generate local Wrangler configuration from .env
├── docs/images/                   # README screenshots with an example email address
├── .env.example                   # Deployment configuration example
├── .dev.vars.example              # Local runtime secrets example
├── .gitignore
├── package.json
├── package-lock.json
├── wrangler.toml                  # Shared configuration template
├── wrangler.local.toml            # Generated configuration (ignored)
└── README.md
```

## Requirements

- Node.js **22 or newer** and npm.
- A Cloudflare account with Workers, D1, Durable Objects, and Email Routing available.
- A domain configured for Cloudflare Email Routing.
- A Dialog account that can receive login OTPs at your routed email address, plus the service number whose usage you want to read.
- For the optional device client: an ESP32 board, Wi-Fi, Arduino IDE, and the Espressif ESP32 board package. The screenshot uses a LOLIN C3 Mini.

## Cloudflare setup

### 1. Install dependencies and sign in

```bash
npm ci
npx wrangler login
```

### 2. Create a D1 database

```bash
npx wrangler d1 create mydialog
```

Keep the returned database name and UUID for the next step. The application creates its `store` table automatically; no SQL migration command is required. The Durable Object migration is already in `wrangler.toml`.

### 3. Configure deployment settings

```bash
cp .env.example .env
```

Edit `.env`:

```dotenv
WORKER_NAME=dialog-router-data
D1_DATABASE_NAME=mydialog
D1_DATABASE_ID=your-d1-database-uuid
```

Replace the database ID with the UUID returned by Cloudflare. The all-zero UUID in `.env.example` is only a placeholder.

`npm run configure` reads `.env`, validates these values, and generates `wrangler.local.toml` from the shared `wrangler.toml`. Shell environment values take precedence over `.env`, allowing the same script to run in CI. Edit shared bindings or migrations in `wrangler.toml`; generated files are overwritten.

Wrangler configuration fields and Worker runtime variables are separate concerns; this project uses a generation step for the deployment fields. See the [Wrangler configuration reference](https://developers.cloudflare.com/workers/wrangler/configuration/).

### 4. Deploy and set runtime secrets

```bash
npm run deploy
npm run secret -- put ACCESS_KEY
npm run secret -- put DEVICE_KEY
npm run secret -- put EMAIL
npm run secret -- put MSISDN
```

Each secret command prompts for its value. Set all four before using the application.

| Secret | Purpose | Example / guidance |
| --- | --- | --- |
| `ACCESS_KEY` | Browser password for username `me` | A long, random password |
| `DEVICE_KEY` | Device password for username `esp32` | A different long, random password |
| `EMAIL` | MyDialog login email and incoming OTP recipient | `mydialog@example.com`, replaced with your real routed address |
| `MSISDN` | Dialog service number sent to the usage API | Your account's service number; dummy format: `94770000000` |

`.env` contains deployment settings only. Production runtime secrets must be set separately; copying `.dev.vars` does not upload them. See Cloudflare's [local environment variables and secrets documentation](https://developers.cloudflare.com/workers/local-development/environment-variables/).

### 5. Route OTP email to the Worker

1. Enable **Email Routing** for your domain in Cloudflare and complete its DNS setup.
2. Create a custom address matching the Worker's `EMAIL` secret and the email used by your Dialog account.
3. Set its routing action to **Send to a Worker**, then select the deployed Worker.
4. Send a test email to this address and verify that it appears in the inbox.
5. Open `/usage` to start a Dialog login. Keep Email Routing working so the Worker can receive the OTP.

No cron or queue trigger is required. The example email in the screenshot cannot receive your OTP.

### 6. Open the application

Use the URL printed by deployment, for example:

```text
https://dialog-router-data.YOUR_SUBDOMAIN.workers.dev
```

Sign in with username **`me`** and your `ACCESS_KEY` password.

| Route | Response | Allowed credentials |
| --- | --- | --- |
| `/` | Web inbox | `me` + `ACCESS_KEY` |
| `/api/messages` | Recent messages as JSON | `me` + `ACCESS_KEY` |
| `/api/messages?to=mydialog%40example.com` | Messages filtered by recipient substring | `me` + `ACCESS_KEY` |
| `/usage` | Plain-text package balances and expiry | Browser or device credentials |

To check usage from a terminal, let curl prompt for the password:

```bash
curl --user me https://dialog-router-data.YOUR_SUBDOMAIN.workers.dev/usage
```

The initial login can take over a minute while waiting for an OTP. Later requests reuse saved cookies until a new login is necessary.

## ESP32 setup

1. Install the **esp32 by Espressif Systems** board package in Arduino IDE.
2. Copy `Device/esp32_usage/config.example.h` to `Device/esp32_usage/config.h`.
3. Fill in `WIFI_SSID`, `WIFI_PASS`, the full Worker `/usage` URL, and the same `DEVICE_KEY` set on the Worker.
4. Open `Device/esp32_usage/esp32_usage.ino`, select your board and port, then upload it.
5. Open Serial Monitor at **115200 baud**.

`WiFi`, `WiFiClientSecure`, and `HTTPClient` are supplied by the ESP32 board package. No additional Arduino libraries are needed. Usage prints at startup and every 15 minutes; adjust `INTERVAL_MS` to change the interval. The HTTP timeout is 120 seconds to accommodate OTP login.

## Local development and checks

```bash
cp .dev.vars.example .dev.vars
# Replace the example runtime settings in .dev.vars.
npm run dev
```

Local development also requires `.env` deployment settings. Local D1 and Durable Object state are separate from production. Real routed OTP emails arrive at the deployed Worker, so a local usage request cannot complete its OTP flow automatically; verify the full login flow on the deployed Worker.

| Command | Action |
| --- | --- |
| `npm run configure` | Generate the ignored local Wrangler configuration |
| `npm run dev` | Start the local Worker |
| `npm run check` | Check JavaScript syntax |
| `npm run deploy:check` | Build the Worker without deploying |
| `npm run deploy` | Deploy to Cloudflare |
| `npm run tail` | Stream deployed Worker logs |
| `npm run secret -- put NAME` | Set a production Worker secret |

## Storage and current limitations

- **Inbox:** the last 50 messages live in one Durable Object's memory. Eviction or redeployment clears them. Attachment names, MIME types, and sizes are retained, but attachment contents are discarded.
- **D1:** stores session cookies, the latest OTP, and the last OTP request time in the `store` table. These records persist; there is no automatic expiry cleanup.
- **Email handling:** HTML email uses a sandboxed iframe. OTP extraction requires the configured recipient, a `From` header containing `dialog`, and a six-digit code. This sender substring check is not sender authentication.
- **Device TLS:** the sketch currently calls `client.setInsecure()`, which disables server certificate verification. Configure a trusted CA certificate before relying on it on untrusted networks.
- **Dialog integration:** uses Dialog website endpoints that may change. Concurrent requests can overlap during login; wait for one login attempt to finish before retrying.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Configuration script fails | Use Node.js 22+, populate all three `.env` settings, and supply a UUID for `D1_DATABASE_ID`. |
| Browser returns `401` | Confirm `ACCESS_KEY` is set and sign in as `me`. |
| ESP32 returns `401` | Confirm both runtime keys exist, use the matching `DEVICE_KEY`, and request exactly `/usage` as `esp32`. |
| OTP email does not arrive | Check `EMAIL`, the Dialog account email, Email Routing DNS/rule, and `npm run tail`. |
| Asked to wait two minutes | The Worker limits OTP requests to one per two minutes. Wait before retrying. |
| Empty inbox after a deployment | Inbox messages are held in memory only. |
| Usage API fails after login | Check `MSISDN`, the account's linked service, and whether Dialog changed its website API. |
| Serial output is unreadable | Select 115200 baud, matching `Serial.begin(115200)`. |

## Publishing to GitHub

Commit the source, lockfile, shared `wrangler.toml`, example configuration files, README, and `docs/images/`. The ignore rules exclude `.env`, `.dev.vars`, `wrangler.local.toml`, device `config.h`, dependency folders, Wrangler state, logs, and build output.

Check `git status` and review your diff before publishing. Ignore rules do not remove files already tracked by Git or erase values from earlier commits. Keep real credentials and personal account details out of committed examples and screenshots.
