# Hosting Linger's website on Vercel

**Short version:** Vercel can host Linger's **website and app screens**. It cannot host the **terminal server**.
So you run two things:

```
 Browser ──► linger.sparktac.in        (Vercel: static pages + the app's JavaScript)
    │
    └──────► api.linger.sparktac.in    (your VPS: sign-in, database, terminals, WebSockets)
```

Why not everything on Vercel? Linger keeps real terminal processes running for hours, holds WebSocket
connections open, runs SSH inside a sandbox and stores data in a database file. Vercel runs short-lived
serverless functions and has no always-on processes, so none of that can live there. The VPS stays; Vercel
only serves the static files.

**Is it worth it?** Vercel adds a global CDN and preview deployments for the site. It does *not* make terminals
faster or the app more scalable, and it adds a second hostname. If you only need a custom domain, serving
everything from the VPS (the current setup, see `deploy/README.md`) is simpler. Also note: Vercel's free Hobby
plan is for personal, non-commercial use. A product with paid plans needs a paid Vercel plan. Check their current terms.

Everything below is already wired up in this repo (`client/vercel.json`, the `VITE_API_BASE` setting and an
optional cookie domain on the server). You only follow the steps.

---

## Part 1: Prepare the VPS (the API host)

1. **DNS:** add an `A` record `api.linger.sparktac.in` → your VPS's public IP. (If you use Cloudflare, proxied is fine; turn WebSockets on.)
2. **Certificate** for `api.linger.sparktac.in` (for example `sudo certbot certonly --nginx -d api.linger.sparktac.in`).
3. **nginx:** install the backend-only site, which exposes just `/api/` and `/ws/` and returns 404 for everything else:
   ```sh
   sudo install -m 644 deploy/nginx-api.linger.sparktac.in.conf /etc/nginx/sites-available/api.linger.sparktac.in
   sudo ln -sf /etc/nginx/sites-available/api.linger.sparktac.in /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```
   (It reuses the `kestrel_login` rate-limit zone and `/etc/nginx/kestrel-proxy.conf` from the main install.)
4. **App settings:** in `/etc/kestrel.env` set the *site's* address (not the API's) and the cookie domain:
   ```
   KESTREL_ORIGIN=https://linger.sparktac.in
   KESTREL_COOKIE_DOMAIN=linger.sparktac.in
   ```
   `KESTREL_ORIGIN` must be exactly the address people type in the browser: the server checks it on every
   request. `KESTREL_COOKIE_DOMAIN=linger.sparktac.in` lets the sign-in cookie work on `api.linger.sparktac.in` too,
   and *only* on `linger.sparktac.in` and its subdomains (do not widen it to `.sparktac.in`).
5. Restart the web service only: `sudo systemctl restart kestrel`. Open terminal sessions keep running.

> The server accepts one site address. Once `KESTREL_ORIGIN` is `https://linger.sparktac.in`, any older address
> (for example the temporary `rex.jenilsaija.in`) stops working.

## Part 2: Create the Vercel project

1. In Vercel: **Add New → Project → Import** the GitHub repo `Jenilsaija/Linger`.
2. **Root Directory:** `client`. **Framework Preset:** Other. Leave build and output settings alone: they come from `client/vercel.json`
   (`npm run build`, output `dist`).
3. **Environment Variables** (Production, and Preview if you want previews to talk to the API):

   | Name | Value |
   |---|---|
   | `VITE_API_BASE` | `https://api.linger.sparktac.in` |

   The terminal WebSocket address is derived from this (`wss://api.linger.sparktac.in`). Set `VITE_WS_BASE`
   only if the WebSocket lives somewhere different.
4. **Deploy.**
5. **Domain:** Project → Settings → Domains → add `linger.sparktac.in`, then create the DNS record Vercel shows you
   (usually a `CNAME` to `cname.vercel-dns.com`). Vercel issues the certificate automatically.

Prefer the command line? From `client/`: `npm i -g vercel && vercel link && vercel env add VITE_API_BASE production && vercel --prod`.

**If your API host has a different name**, change it in `client/vercel.json` (the two addresses in
`connect-src`) and in `VITE_API_BASE`. The browser's security policy blocks calls to any host not listed there.

## Part 3: Check that it works

1. Open `https://linger.sparktac.in`. The landing page loads with the new look.
2. Sign in, open a host, and type in the terminal. Output should stream.
3. In the browser's Network tab, API calls go to `api.linger.sparktac.in` and return 200 or 401, never a CORS error.
4. From any computer, confirm other websites are refused:
   ```sh
   curl -i -X OPTIONS https://api.linger.sparktac.in/api/me -H 'Origin: https://evil.example'   # expect 403, no Access-Control-Allow-Origin
   ```

## Day to day

- **Site changes:** push to `main`. Vercel rebuilds and publishes.
- **Server changes:** on the VPS, `git pull && (cd server && npm ci) && sudo systemctl restart kestrel`.
  Sessions survive a restart of `kestrel`. They do not survive a restart of `kestrel-ptyd` or a reboot.
- **Roll back to everything on the VPS:** unset `KESTREL_COOKIE_DOMAIN`, point the domain at the VPS, run the normal
  build there (`deploy/README.md`) and restart `kestrel`. No code change is needed: without `VITE_API_BASE` the app
  talks to its own host.

## What you give up

- A second hostname and a stricter browser security policy to keep in sync (`vercel.json` and `VITE_API_BASE`).
- Pages and the API are now on different hosts, so the sign-in cookie is shared across `linger.sparktac.in` and `api.linger.sparktac.in`.
  It stays `HttpOnly`, `Secure` and `SameSite=Strict`, and every state-changing request is still checked against `KESTREL_ORIGIN`.
- Cross-origin calls are allowed for exactly one origin (the site) and nobody else.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Signs in, then immediately signed out | `KESTREL_COOKIE_DOMAIN` is missing, or does not cover the API host. Use `linger.sparktac.in`. |
| Terminal says "reconnecting" forever | `VITE_API_BASE` not set at build time (redeploy after setting it), or WebSockets blocked by Cloudflare or nginx. |
| Console: "blocked by Content-Security-Policy" | The API host in `client/vercel.json` `connect-src` does not match `VITE_API_BASE`. |
| Every request returns 403 | `KESTREL_ORIGIN` does not exactly match the site address (check `https` and `www`). |
| Console: CORS error | `KESTREL_COOKIE_DOMAIN` is empty, so the server is not in split mode. Set it and restart `kestrel`. |
| 404 on `/pricing`, `/app`, `/install` | The Vercel project's Root Directory is not `client`. |
| Share links show a blank page | `client/vercel.json` rewrite for `/s/:token` is missing or the project root is wrong. |

## Tested

The split setup was tested with a static site on one host and the API on another (real browser): the sign-in cookie
domain, logout, cross-origin API calls with credentials, the live terminal WebSocket, typing, the contact page,
the settings pages, and refusal of other origins. It has not been tried on Vercel itself, so run the checks in Part 3.

## HTTP-only API on Vercel

For first admin setup, login, and contact administration without a terminal host, deploy the API separately with project root `server` and Framework Preset **Other**. Leave build and output directory overrides unset. The backend uses `server/vercel.json` to route API requests to `api/linger.mjs`. Check the deployment Functions list for `/api/linger`. A deployment still targeting `src/server.js` is using a different configuration. When `VERCEL=1`, Linger skips the local PTY daemon and sandbox startup, disables local shells and supports saving SSH profiles and generating keys. Live connections and connectors are unavailable. To enable them, run the API on a Linux VPS using the same PostgreSQL database and master key, and point the API domain there. The frontend can stay on Vercel. Use the VPS deployment above for terminals and persistent WebSockets.

Configure the API project with the following private environment variables.

- `KESTREL_DATABASE_URL` or `DATABASE_URL` pointing to PostgreSQL. Use a pooled endpoint for serverless connections.
- `KESTREL_MASTER_KEY` containing the same 32-byte base64 key on all instances. Preserve the existing key when migrating.
- `KESTREL_ORIGIN=https://linger.sparktac.in`
- `KESTREL_COOKIE_DOMAIN=linger.sparktac.in`
- `KESTREL_SETUP_TOKEN` containing a separate random value from `openssl rand -hex 32`. Use this value on the setup screen. Remove it after enrollment and redeploy.

Keep secrets out of frontend settings. Set `VITE_API_BASE=https://api.linger.sparktac.in` on the client project. Redeploy both projects after changes. Before enrollment, GET /api/admin/setup on the API should return `{"available":true}`. After enrollment the API returns 404 and the screen redirects to sign-in.
