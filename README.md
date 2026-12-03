# web

The browser app of **Chance**: a React single-page app built with Vite and TypeScript. Users sign in with OpenID
Connect, and every call reaches the services through the gateway on the same origin (ADR-024, requirement 15): the
gateway serves the app as the backend of `/` (Service `web`) and routes `/v1/...` to the services, with the user's
access token on each request.

## Run locally

Node.js 24 or newer. Locally the app uses the same pieces as the other repositories: Keycloak from
[`identity`](../identity) (`docker compose up -d --build` there; port 8081, realm imported with
`CHANCE_WEB_URL=http://localhost:5173`) and a gateway on `http://localhost:8000` that routes `/v1/...`.

```bash
npm ci
npm run dev        # http://localhost:5173; fixed, because the realm and payments name this port
```

The dev server forwards `/v1` and `/checkout` to the gateway, so the browser sees one origin, as in the cluster; for
another gateway, start it with `GATEWAY_URL=http://host:port npm run dev`. The sign-in goes to Keycloak directly, at the
`issuer` of `public/config.json` (`http://localhost:8081/realms/chance`). PKCE only works in a secure context, which
means https or `localhost`.

Checks, the same ones the pipeline runs:

```bash
npm run lint          # ESLint with type information and the React hooks rules
npm run typecheck     # strict tsc, no output
npm test              # Vitest in jsdom; -- --coverage adds the 80 % gate on src
npm run build         # type check, then the Vite build into dist/
npm run preview       # dist/ on :4173, with the same forwarding
```

## Runtime configuration

The same image runs in every environment because the settings are not built in: before it starts, the app fetches
`/config.json`, which is served next to its files, and checks it (`src/config/runtime-config.ts`). None of the settings
is secret. When one is missing or wrong, the app stops and names it.

| Setting | Required | Default | What it is |
|---|---|---|---|
| `issuer` | yes | none | The Keycloak realm that issues the tokens, e.g. `https://chance.example/realms/chance` |
| `clientId` | no | `web` | The realm's public client for this app |
| `apiBase` | no | `""` | Put in front of every API path; empty keeps the calls on this origin, the normal case |
| `depositSuccessPath` | no | `/deposits/success` | Where the payment page returns the buyer after paying; the path of payments' `DEPOSIT_SUCCESS_URL` |
| `depositCancelPath` | no | `/deposits/cancelled` | The same after declining; the path of payments' `DEPOSIT_CANCEL_URL` |

## Dependencies

All pinned to exact versions in `package.json` (`.npmrc` has `save-exact`), with `package-lock.json`; versions taken
from the npm registry on 2026-11-11. TypeScript stays on 6.0.3: typescript-eslint 8.72 supports TypeScript only below
6.1.0, so 7.0 is out of its range.
