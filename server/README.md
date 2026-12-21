# Route proxy (OpenRouteService)

The TEF viewer calls this small service to get walking, driving and bicycle routes.
The OpenRouteService (ORS) API key stays here, on the server. It is never sent to the
browser, never returned in a response, and never logged.

Dependency-free Node.js service (Node 18 or newer; tested on Node 24). No `npm install` is needed.

## Endpoints

| Method | Path          | Purpose |
|--------|---------------|---------|
| POST   | `/api/route`  | Body: `{"mode":"walking"\|"driving"\|"cycling","origin":[lon,lat],"destination":[lon,lat],"waypoints":[[lon,lat],...]}`. `waypoints` is optional and may be left out. Returns `{mode, provider, distance_m, duration_s, geometry:[[lon,lat],...], steps:[{instruction,name,distance_m,duration_s}], alternatives:[...]}`. |
| GET    | `/healthz`    | Liveness check. Returns `{ok:true, provider}`. |

- Modes map to ORS profiles: `walking` → `foot-walking`, `driving` → `driving-car`, `cycling` → `cycling-regular` (bicycle, not e-bike or motorcycle).
- All coordinates are `[longitude, latitude]` in WGS84.
- `waypoints` are intermediate stops, sent to ORS in the order given: origin, stops, destination. At most **48 stops** are accepted (ORS allows 50 coordinates per request; origin and destination use two).
- `alternatives` are returned only for a plain origin-to-destination route (no stops). Only routes that ORS actually returns are passed on.

Errors use a stable code: `BAD_REQUEST` (400), `NO_ROUTE` (422), `QUOTA_EXCEEDED` (429), `RATE_LIMITED` (429), `SERVICE_AUTH` (502, the server's key was rejected), `ROUTE_TOO_LARGE` (422), `UPSTREAM_TIMEOUT` (504), `UPSTREAM_NETWORK` / `UPSTREAM_ERROR` / `UPSTREAM_BAD_RESPONSE` (502).

## Configuration (environment variables)

| Variable | Required | Default | Meaning |
|----------|----------|---------|---------|
| `ORS_API_KEY` | yes (when `ROUTE_PROVIDER=ors`) | — | Your ORS API key. The server refuses to start without it. |
| `ROUTE_PROVIDER` | no | `ors` | Routing provider. Only `ors` is built in. See "Changing provider". |
| `ALLOWED_ORIGINS` | for the public site | empty | Comma-separated browser origins allowed to call the API, e.g. `https://globe.rsisoftech.com`. When empty, only the local viewer is allowed: `http://127.0.0.1:8090` and `http://localhost:8090`. |
| `PORT` | no | `8080` | Listening port (hosting platforms usually set this for you). |
| `RATE_LIMIT_PER_MINUTE` | no | `30` | Requests per client IP per minute. |
| `TRUST_PROXY` | no | `0` | Set to `1` only behind a trusted reverse proxy, so the rate limit uses `X-Forwarded-For`. |
| `ORS_BASE_URL` | no | `https://api.heigit.org/openrouteservice` | Override for a self-hosted ORS instance. The old host `api.openrouteservice.org` was retired (HTTP 410) and must not be used. |

Never put `ORS_API_KEY` in a file in this repository. `.env` is already in `.gitignore`. Set the key in your host's secret or environment settings.

## Get an ORS key

1. Create an account at https://openrouteservice.org and open the dashboard.
2. Create an API token. Treat it as a password.
3. Note your plan's quota. Requests beyond it return `QUOTA_EXCEEDED`.

## Run locally

The viewer runs on `http://127.0.0.1:8090` and the proxy on port 8091. The viewer uses
`http://127.0.0.1:8091/api/route` automatically when it is opened on `127.0.0.1` or `localhost`
(see `custom/nav/nav-config.js`), and the proxy allows `http://127.0.0.1:8090` by default.

PowerShell (from the project folder):

```powershell
$env:ORS_API_KEY = "<your key>"
$env:PORT = "8091"
node server/server.js
```

Bash:

```bash
ORS_API_KEY="<your key>" PORT=8091 node server/server.js
```

Check `http://127.0.0.1:8091/healthz`. Then serve the viewer on port 8090 (`npm run serve`, or serve
`dist/` with a server that sends the headers in `web.config`) and open `http://127.0.0.1:8090/TE.html`.

To run the unit tests (no key needed):

```bash
npm test
```

## Deploy

The proxy must be served over HTTPS, because browsers only allow location on secure pages and the viewer is HTTPS. Pick one of the options below.

In every option, the viewer must be able to reach the proxy at `routeApiUrl` in `custom/nav/nav-config.js`.
When the viewer is not on localhost, that value is `/api/route` (same origin). If the proxy is on another
host, change `routeApiUrl` to its full URL and add the viewer's origin to `ALLOWED_ORIGINS`.

### Option A: Render (simplest)

1. Push this repository (without `.env`) to GitHub.
2. In Render, create a **New Web Service** from the repository.
3. Settings:
   - **Runtime:** Node
   - **Build command:** `echo no build needed`
   - **Start command:** `node server/server.js`
   - **Health check path:** `/healthz`
4. Environment variables:
   - `ORS_API_KEY` = your key (mark as secret)
   - `ALLOWED_ORIGINS` = `https://globe.rsisoftech.com`
   - `TRUST_PROXY` = `1`
5. Deploy. Your endpoint is `https://<service-name>.onrender.com/api/route`.
6. Set `routeApiUrl` in `custom/nav/nav-config.js` to that full URL, then redeploy the viewer.

### Option B: Azure App Service (Node LTS)

1. Create a Web App, runtime stack Node 20 LTS or newer, Linux.
2. Deploy the repository (or the `server/` folder plus `package.json`).
3. Configuration → Application settings: add `ORS_API_KEY` (use Key Vault reference if available), `ALLOWED_ORIGINS`, `TRUST_PROXY=1`.
4. Configuration → General settings → Startup command: `node server/server.js`.
5. Health check: `/healthz`. Endpoint: `https://<app-name>.azurewebsites.net/api/route`.
6. Set `routeApiUrl` in `custom/nav/nav-config.js` to that full URL, then redeploy the viewer.

### Option C: Same domain as the viewer (no CORS)

If the viewer's IIS site (`web.config` is present) is on a server you control, host the proxy on that machine and forward the path with a reverse proxy:

1. Run the proxy as a Windows service or with a process manager (for example NSSM or PM2) on `localhost:8080`.
2. In IIS, install Application Request Routing and URL Rewrite, enable proxy, and add a rule that sends `^api/route$` to `http://localhost:8080/api/route`.
3. Keep `routeApiUrl` at `/api/route` (the default for non-local viewers). No CORS setting is needed for same-origin calls.

The normal production `web.config` intentionally does not contain a `<rewrite>` section, because IIS installations without URL Rewrite reject the entire site configuration. After URL Rewrite and ARR are installed and ARR proxy is enabled, merge the `<rewrite>` element from [iis-route-proxy.config](../iis-route-proxy.config) into `web.config`. Start the proxy with `ORS_API_KEY`, then verify `https://<viewer-host>/api/healthz` returns JSON containing `ok: true` before testing navigation. Without this optional setup, the viewer still opens but routing reports HTTP 404.

Note: `iisnode` is no longer maintained, so do not use it for this service.

## Changing provider later

1. Add `server/providers/<name>.js` exporting `createProvider(options)` with a `route({mode, origin, destination, waypoints})` method that returns the normalised shape above. Map provider errors to `ProviderError` codes.
2. Register it in `server/providers/index.js`.
3. Set `ROUTE_PROVIDER=<name>` and its credentials. The browser code does not change.

## Security notes

- The key is read only from the environment and sent only to the provider's API.
- Inputs are validated (mode whitelist, coordinate ranges, stop count, body size ≤ 8 KB).
- Browser access is limited to `ALLOWED_ORIGINS`, or to the local viewer when that is unset.
- Provider error bodies are not forwarded to the browser.
- No GPS history is stored. The server keeps no request data beyond the in-memory rate-limit counters.
