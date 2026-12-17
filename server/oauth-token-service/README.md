# R.Bug Assist — Atlassian OAuth token service

R.Bug Assist can connect to Jira Cloud with **OAuth (Sign in with Atlassian)** instead of an API token. Atlassian's
OAuth 2.0 (3LO) needs a client secret to swap the sign-in code for tokens, and a secret can't be kept safe inside a
browser extension — so this small service holds it.

It only exchanges and refreshes tokens. It never receives screenshots, logs, recordings or issue data (the extension
talks to Jira directly), and it stores nothing except a one-time hand-off of up to two minutes, in memory.

## 1. Create the Atlassian OAuth app (once, by a Jira admin)

1. Go to <https://developer.atlassian.com/console/myapps/> → **Create** → **OAuth 2.0 integration**. Name it
   "R.Bug Assist".
2. **Permissions** → **Jira API** → _Add_, then _Configure_ and add these classic scopes:
   `read:jira-work`, `write:jira-work`, `read:jira-user`.
3. **Authorization** → OAuth 2.0 (3LO) → _Configure_ → **Callback URL**:
   `https://<your service address>/oauth/atlassian/callback`
4. **Settings** → copy the **Client ID** and **Secret**.
5. **Distribution** (only if people outside your Atlassian site will sign in): set to _Sharing_.

## 2. Run the service

Any host that runs Node 18+ or Docker and serves **https** works (Azure App Service, Render, Railway, Fly.io, an
internal VM behind a reverse proxy…).

```bash
cp .env.example .env        # fill in ATLASSIAN_CLIENT_ID, ATLASSIAN_CLIENT_SECRET, PUBLIC_URL
node --env-file=.env server.mjs
# or
docker build -t rbug-oauth . && docker run --env-file .env -p 8787:8787 rbug-oauth
```

Check it: `https://<your service address>/health` → `{"ok":true}`.

Run **one instance** (the hand-off lives in memory). Restrict sign-ins to your team's extension with
`ALLOWED_EXTENSION_IDS` (comma-separated; the ID is shown on `chrome://extensions` under R.Bug Assist).

### Or: deploy on Cloudflare Workers (free, no cold starts)

`worker.mjs` is the same service for Cloudflare Workers: same endpoints, same responses, so the extension works with
either. Workers don't sleep when idle, and the free plan (100,000 requests/day) is far more than this needs.

Because a Worker keeps no memory between requests, the hand-off is not stored: the tokens are sealed with AES-256-GCM
(key derived from the client secret) into the redirect back to the extension, and opened again on claim after
checking the 2-minute expiry, the extension id and the verifier. Nothing is stored anywhere, so you can run any number
of instances. Unlike the Node version, a hand-off can be claimed more than once within its 2 minutes — but only with
the verifier, which never leaves the extension.

1. Sign up at <https://dash.cloudflare.com/sign-up> (free) and pick a `workers.dev` subdomain.
2. From this folder:

   ```bash
   npx wrangler login
   npx wrangler deploy                                  # prints https://rbug-oauth.<subdomain>.workers.dev
   npx wrangler secret put ATLASSIAN_CLIENT_SECRET      # paste the secret when asked
   ```

3. In `wrangler.toml` set `PUBLIC_URL` to the address printed above (no trailing slash), `ATLASSIAN_CLIENT_ID`, and
   optionally `ALLOWED_EXTENSION_IDS`, then run `npx wrangler deploy` again.
4. In the Atlassian app set the callback URL to `https://rbug-oauth.<subdomain>.workers.dev/oauth/atlassian/callback`.
5. Check it: `https://rbug-oauth.<subdomain>.workers.dev/health` → `{"ok":true}`.

Changing the client secret invalidates any sign-in that is in progress (they last at most 2 minutes); signed-in users
are not affected.

## 3. Connect from R.Bug Assist

Settings → **Connectors** → Jira → **Sign in with Atlassian**. Enter the service address the first time, sign in,
allow access, and pick your Jira site if you have several. Tokens are stored encrypted with your passphrase and
refreshed automatically.

## Endpoints

| Method | Path                        | Purpose                                                                    |
| ------ | --------------------------- | -------------------------------------------------------------------------- |
| GET    | `/health`                   | Liveness check                                                             |
| GET    | `/oauth/atlassian/config`   | Client ID, scopes and callback URL for the extension                       |
| GET    | `/oauth/atlassian/callback` | Atlassian redirect: exchanges the code, then redirects to the extension    |
| POST   | `/oauth/atlassian/claim`    | `{ handoff, verifier }` → tokens (once; verifier must match the challenge) |
| POST   | `/oauth/atlassian/refresh`  | `{ refresh_token }` → new tokens                                           |

Security notes: the client secret never leaves this service; tokens are handed only to the extension that started
the sign-in (bound by a SHA-256 challenge, PKCE-style); hand-offs expire after two minutes and work once; nothing is
logged except the start-up message.
