# Configuration

The server reads these environment variables at startup; with Docker they come from the `.env` file next to `compose.yaml` ([example](../docker/.env.example)). If one is missing or invalid, the server stops and lists what is wrong. Everything else (Immich, Lulu, Claude, notifications) is set in the app under **Settings**.

## Required

| Variable | Purpose |
|---|---|
| `SECRET_KEY` | At least 32 characters; create one with `openssl rand -hex 32`. Signs the session cookie and derives (HKDF) the AES-256-GCM key that encrypts stored credentials. Changing it logs everyone out and makes stored API keys unreadable. |
| `ADMIN_PASSWORD` or `ADMIN_PASSWORD_HASH` | The admin login: plain text, or an argon2 PHC string (`$argon2id$...`) if you do not want the password in a file. [`docker/.env.example`](../docker/.env.example) has the command that makes a hash. Put the hash in single quotes. |

## Optional

| Variable | Default | Purpose |
|---|---|---|
| `PUBLIC_URL` | empty | External HTTPS address, for share links, the colophon QR code, notification links, Lulu's PDF downloads and Lulu's webhook. Settings can override it. Without it, share links use the address in your browser and ordering from Lulu is off. |
| `TZ` | UTC | Time zone (IANA name) for timestamps and logs. |
| `TRUST_PROXY` | `true` | Whose `X-Forwarded-For` to believe for per-IP rate limits: `true`, `false`, or proxy IPs/CIDRs separated by commas. |
| `TRUST_CF_ACCESS` | `false` | `true` accepts Cloudflare Access's `Cf-Access-Authenticated-User-Email` header as the admin login. Only safe when the app is reachable through Cloudflare alone. |
| `LOG_LEVEL` | `info` | pino level: `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. |

The session cookie is `Secure` only on HTTPS requests, so logging in at `http://<nas>:3080` works too.

## Set by the image

Change these only if you know why.

| Variable | In the image | From source | Purpose |
|---|---|---|---|
| `PORT` | `3080` | `3080` | Listen port |
| `HOST` | `0.0.0.0` | `0.0.0.0` | Listen address |
| `DATA_DIR` | `/data` | `./data` | SQLite database, caches, renders, exports |
| `WEB_DIST` | `/app/web` | `apps/web/dist` | Built web app; served only if it contains `index.html` |
| `NODE_ENV` | `production` | `development` | `production` turns on the content security policy and JSON logs |
| `PLAYWRIGHT_BROWSERS_PATH` | `/ms-playwright` | Playwright's default | Where Chromium is installed |

## Development only

| Variable | Purpose |
|---|---|
| `LULU_BASE_URL` | Points the Lulu client at `apps/server/src/test/fake-lulu.ts` instead of api.lulu.com |
| `AI_BASE_URL` | Points the Anthropic SDK at `apps/server/src/test/fake-claude.ts` |
