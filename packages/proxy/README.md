# @buildaharness/proxy

LLM proxy that keeps API keys server-side. Ships as both a **Cloudflare Worker** (zero-infrastructure deploy) and a **Node.js/Docker service** (self-hosted).

**Not on npm.** It is an application you deploy from this repository, not a library: `@buildaharness/proxy` is not published (`npm view` finds no such package), and `package.json` points `main` at `src/index.ts` and has no build step or `files` list. `/llm/chat` forwards to Anthropic or OpenAI by the model id (`claude-*`, or `gpt-*`, `o1-*`, `o3-*`); a model id with another prefix is refused. The other providers the assistant supports (OpenRouter, DeepSeek) are called directly with the user's own key and do not use this proxy.

## Quickstart — Cloudflare Worker

```bash
# 1. Authenticate with Cloudflare
wrangler login

# 2. Set secrets (stored encrypted in Cloudflare — never in wrangler.toml)
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put OPENAI_API_KEY
wrangler secret put PROXY_SECRET
# optional: wrangler secret put BRAVE_API_KEY   (shared fallback for /web/search, token holders only)

# 3. Set the allowed origin for CORS (your frontend URL)
#    Edit wrangler.toml [vars] ALLOWED_ORIGIN, or override per environment.

# 4. Deploy
wrangler deploy
```

### Local dev (miniflare)

Create `.dev.vars` (gitignored) in this directory:

```
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
PROXY_SECRET=local-secret
ALLOWED_ORIGIN=http://localhost:5173
```

Then run:

```bash
wrangler dev
```

The proxy starts on `http://localhost:8787`.

### Route configuration

After deploying, add a route in `wrangler.toml` to serve traffic from your domain:

```toml
[[routes]]
pattern = "proxy.yourdomain.com/*"
zone_name = "yourdomain.com"
```

## Quickstart — Node.js / Docker

```bash
# Build
# from the repository root
docker build -f packages/proxy/Dockerfile -t buildaharness-proxy .

# Run (all secrets passed as env vars — never bake them into the image)
docker run -p 8787:8787 \
  -e ANTHROPIC_API_KEY=sk-ant-... \
  -e OPENAI_API_KEY=sk-... \
  -e PROXY_SECRET=your-secret \
  -e ALLOWED_ORIGIN=http://localhost:5173 \
  buildaharness-proxy
```

### docker-compose (proxy + static React app)

See `docker-compose.yml` in this directory. Copy `.env.example` to `.env` and fill in your secrets, then (the compose file forwards only `PORT`, `ALLOWED_ORIGIN`, the two provider keys and `PROXY_SECRET`; add `BRAVE_API_KEY`, `TRUST_PROXY_HEADERS`, `TRUST_CF_CONNECTING_IP`, `AUTH_FAILS_PER_HOUR` or the `WEB_*` quota vars under `environment:` if you need them):

```bash
docker compose up
```

## Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/health` | — | Health check (returns `{"status":"ok"}`) |
| `POST` | `/auth/token` | — | Exchange `PROXY_SECRET` (`{ secret }`) for a 1-hour JWT. The secret is compared in constant time; failed attempts are throttled per client IP (`AUTH_FAILS_PER_HOUR`, default 10/hour) and a blocked caller gets `429` with `Retry-After` |
| `POST` | `/llm/chat` | Bearer JWT | Forward chat completion request to Anthropic or OpenAI |
| `POST` | `/web/search` | Bearer JWT, or an allowed origin (see below) | Run a Brave web search server-side (`{ query, braveApiKey? }` → `{ results: [{ title, url, snippet, fetchTag }] }`). `braveApiKey` is normally the caller's own key — sent fresh on every request from chat-ui's Settings-stored config, never persisted here — and takes priority over the `BRAVE_API_KEY` Worker secret, which exists only as a fallback for a self-hosted operator who wants one shared key for their own deployment (used for requests with a token, never for anonymous ones). This exists so the plain-browser build (blocked by CORS calling search providers directly) can search — see the internal plan. Each result carries a `fetchTag` (see `/web/fetch` below) — a signed capability for that exact URL, not a general bearer of fetch rights. |
| `POST` | `/web/fetch` | Bearer JWT, or an allowed origin (see below) | Fetch a URL's text content server-side (`{ url, fetchTag }` → `{ text, finalUrl, truncated }`), so the plain-browser build gets a working `fetch_url` (blocked client-side by CORS + no browser DNS API). **Requires a `fetchTag`**: a signed-URL capability (`src/web-fetch-tag.ts`, `${exp}.${base64url(HMAC-SHA256(PROXY_SECRET, url + "\n" + exp))}`, ~15 min TTL) minted only by `/web/search` (for search results) or `/web/grant` (for user-pasted URLs) — a request whose `fetchTag` doesn't verify against the exact `url`, or has expired, gets `403 untagged target` before the fetch is even attempted. This closes the open-relay hole a bare authenticated fetch proxy would otherwise be: the model can only fetch a URL it was legitimately handed, not one it invented. Once past the tag check, runs the same SSRF guard as `fetch_url`'s desktop/CLI path (`@buildaharness/runtime/web`): rejects non-http(s) schemes, credentialed URLs, non-80/443 ports, and raw IP literals outright; resolves the hostname and rejects a private/loopback/link-local/metadata address, re-checked on every redirect hop (`302 → private target` → `400`, not followed) — a redirect target itself needs no tag, since the client never sees it. Also enforces a streamed byte cap (`Content-Length` can lie) and a content-type allowlist checked against both the header and the sniffed body bytes (`415` if it looks binary); times out a hung fetch (`504`). Zero ambient authority: fixed `User-Agent`, no forwarded client cookies/`Authorization`/headers/IP. A guard rejection is always a `4xx`, never a silent fallback. The Node entry point (`server.ts`) connects only to the address that passed the check. **Known gap:** the Cloudflare Worker cannot hook name lookup, so there a DNS-rebinding window remains between check and connect. |
| `POST` | `/web/grant` | Bearer JWT, or an allowed origin (see below) | Mints a `fetchTag` for a URL the caller vouches for outside of a search result — namely a URL the user typed verbatim in their own message (`{ url }` → `{ fetchTag }`). Callers must only grant URLs sourced directly from a user turn, never from tool output or model text — v1 trusts the caller on this (a later version could have the assistant sign a per-turn nonce instead). Rate-limited more tightly than `/web/fetch` itself (`WEB_GRANT_REQUESTS_PER_HOUR`, default 20/hour/sub) on top of the shared quota below — a URL-signing oracle deserves heavier throttling than an open fetch, since a tag can be replayed against `/web/fetch` repeatedly while valid. |

## Request size limits

A request body over the limit is refused with `413`: 16 KB for `/auth/token` and `/web/*`, 32 MB for `/llm/chat` (which checks the token before reading the body).

## Quotas & observability

Every `/web/*` route sits behind a shared, in-memory (single-instance — see the "runtime parity" note below) quota layer, tuned by the env vars documented in [`../../docs/env-vars.md`](../../docs/env-vars.md):

- **Per-token (JWT `sub`) requests/hour** — `WEB_REQUESTS_PER_HOUR` (default 120), shared across all three routes.
- **Per-client-IP requests/hour** — `WEB_PER_IP_REQUESTS_PER_HOUR` (default 30), layered in front of the per-`sub` ceiling. This matters specifically for a deployment like the hosted `/chat` and `/write` builds, where visitors carry no token — each is counted under their own IP, so one heavy visitor cannot use up the others' allowance.
- **Client identity for the per-IP limit and the `/auth/token` failed-attempt throttle (`AUTH_FAILS_PER_HOUR`, default 10/hour/IP)** — `cf-connecting-ip` is trusted on the Cloudflare Worker; on Node the TCP peer address is used. An IPv6 client is counted by its /64. Set `TRUST_CF_CONNECTING_IP=1` on Node only if the server can be reached through Cloudflare alone. Set `TRUST_PROXY_HEADERS=1` (`true`/`yes`/`on` also work) only behind a reverse proxy that overwrites `X-Forwarded-For`/`X-Real-IP` (the last `X-Forwarded-For` entry is used).
- **`/web/fetch`-specific:** a per-`sub` bytes/hour ceiling (`WEB_BYTES_PER_HOUR`, checked before each fetch and charged with the actual bytes consumed after — a single fetch's own byte cap is unaffected and still enforced by the shared fetch), a per-`sub` max-concurrent-fetches guard (`WEB_MAX_CONCURRENT_FETCHES`), and a proxy-wide per-destination-host throttle (`WEB_HOST_REQUESTS_PER_HOUR`, counting every redirect hop; a trailing dot does not make a new host) so the proxy can't be used to hammer one third party.
- **`/web/search`-specific:** a global (not per-`sub`/IP) daily ceiling on Brave calls (`WEB_BRAVE_DAILY_CEILING`), protecting the shared `BRAVE_API_KEY` fallback from being run up or banned by aggregate traffic. Only requests with a token can use that fallback. Doesn't apply to a request that brings its own `braveApiKey` — that's the caller's own Brave account and quota, not this deployment's.
- **`/web/grant`-specific:** its own tighter per-`sub` ceiling (`WEB_GRANT_REQUESTS_PER_HOUR`), see the endpoint table above.
- **Guard-rejection alerting:** repeated SSRF-guard/tag rejections from one `sub` within an hour (`WEB_GUARD_REJECT_ALERT_THRESHOLD`, default 5) log a `console.warn` alert line — a cheap signal that someone is probing the guard with private-range targets. Not itself a block.

Every `/web/*` call also emits one structured JSON log line via `console.log`/`console.warn` — `{ ts, sub, route, host?, status, bytes?, guardRejectReason? }` — deliberately never the query text or request/response body. For an anonymous visitor `sub` is `anon:<ip>` (IPv6: the /64), so these lines record IP addresses; `wrangler.toml` turns log storage on (Cloudflare keeps it seven days), and a public deployment should say so in its privacy notice.

**Runtime parity.** Quota/concurrency state (`src/rate-limit.ts`) lives in module-level `Map`s — correct for a single Worker isolate or a single Node process, but not shared across multiple isolates/processes behind a load balancer. The route logic that calls into it doesn't know or care which store backs it, so swapping in a Cloudflare Rate Limiting binding / Durable Object / KV, or a Redis-backed store for multi-instance Node, is a change local to `rate-limit.ts` — flagged as a fast-follow in the internal plan's W4 scope, not implemented here.


### Anonymous web access for a hosted page (`ANONYMOUS_WEB_ORIGINS`)

A hosted page cannot keep a secret, so `/web/search`, `/web/fetch` and `/web/grant` can be opened to named browser origins without a token. Set `ANONYMOUS_WEB_ORIGINS` to a comma-separated list of exact origins (the hosted Worker sets it to `https://myaielia.com`); it is off when unset, which is the right setting for a self-hosted proxy.

- A request with no bearer token (or an empty one) is accepted only when its `Origin` header is in the list. Each visitor is then counted as `anon:<their IP>`, so the per-token and per-IP limits above apply to them one by one.
- A bearer token that is sent is always checked, from any origin. A visitor who gives their own proxy address and token (Write: Settings, "Web pages and sources") keeps working, and a wrong token is refused.
- `/llm/chat` and `/auth/token` never become anonymous.
- An anonymous search must send its own `braveApiKey`; the shared `BRAVE_API_KEY` is never used for it (`400` without one).
- `Origin` is set by browsers, but any other client can set it too, so it is not a lock. The rate limits, the per-host throttle and the URL guards are what bound anonymous use, the same as they would for a token that is public in a page's script.

## Environment variables

See [`../../docs/env-vars.md`](../../docs/env-vars.md) for the full reference.
