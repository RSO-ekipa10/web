# web

The browser app of **Chance**: a React single-page app built with Vite and TypeScript. Users sign in with OpenID
Connect at the identity provider, and the app lives on the same origin as the API (ADR-024, requirement 15): the
gateway serves it as the backend of `/` (Service `web`) and routes `/v1/...` to the services.

## What it holds

| Area | Pages | Status |
|---|---|---|
| Shell | sign-in, menu by role, "not allowed", "page not found", login callback | done |
| Tenants | profile, join with an invite code, platform admin (tenants), tenant admin (members, invites) | placeholders |
| Payments | wallet and the two return pages of the payment provider | placeholders |
| Audit | audit log | placeholder |
| Markets, trading, market-data | market list, one market, portfolio, market overview | placeholders |

Every page that is not built yet is a placeholder (`src/pages/OwnedElsewherePage.tsx`) with its real address, menu entry
and access rule. A page takes its place by changing the `element` of its route in `src/routes/route-table.tsx`; the
rest of the shell stays as it is.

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

## Sign-in and roles

- **Flow.** Authorization code with PKCE (S256) against the realm `chance` and its public client `web`, with
  [oidc-client-ts](https://github.com/authts/oidc-client-ts) 3.5.0. For the response type `code` the library makes a code
  verifier and sends its S256 challenge; `signinSilent` uses the refresh token when there is one; `signoutRedirect` drops
  the stored user and sends `id_token_hint` and `post_logout_redirect_uri`. A test builds a real sign-in request from our
  settings and checks the challenge.
- **Return addresses.** `<origin>/auth/callback` after the login, `<origin>/` after the logout; the realm allows
  `${CHANCE_WEB_URL}/*`. The page to return to travels in the login state, so only a path of this app is accepted.
- **Where the tokens live.** In `sessionStorage`, the library's user and its short-lived login state alike; never in
  `localStorage`. A lint rule forbids the name and a test checks where the library writes. The access token lives five
  minutes, and `AuthProvider` renews it with the refresh token when the library says it is about to run out. The realm
  rotates refresh tokens and refuses a reused one, so every renewal (start, a token request, a session refresh, the
  expiring token) goes through one shared call, and the library's own renewal timer is off. A session that cannot be
  renewed ends with a line on the sign-in page.
- **What the app reads from the token (token contract v2).** One organization per token: its alias in the `organization`
  claim is the tenant (two organizations are refused, as the services refuse them), and the tenant role is the one group
  the user has there, `/tenant-admin` or `/trader` in `organization.<alias>.groups`. `platform-admin` is a realm role in
  `realm_access.roles`; a realm role named `trader` or `tenant-admin` counts for nothing. The browser does not check the
  signature: what it reads only shapes the menu, and every service verifies the token itself. A new user has **no app
  role until the first invite code is accepted**; the join page is open to everyone except a platform admin, because an
  invite adds a further organization. The first sign-in asks for the plain scope `chance-organization`, so Keycloak lets
  a member of several organizations pick one.

## Routes and access

`src/routes/route-table.tsx` is the one list of pages. The router, the menu and the guard all read it, so a page hidden
from the menu is refused at its address as well ("Not allowed", with a link to the join page for a user without a
tenant). The API stays the real check.

| Address | Who | Menu entry |
|---|---|---|
| `/profile` | any signed-in user | Profile |
| `/join` | any signed-in user except a platform admin | Join an organization |
| `/markets`, `/markets/:marketId`, `/portfolio`, `/market-data` | trader or tenant admin, in a tenant | Markets, Portfolio, Market data |
| `/wallet`, the two deposit return paths of the configuration | trader or tenant admin, in a tenant | Wallet (return pages: none) |
| `/admin/members`, `/admin/invites`, `/audit` | tenant admin, in a tenant | Members, Invites, Audit log |
| `/platform/tenants` | platform admin | Tenants |

`/` leads to the first page that fits: the tenants for a platform admin, `/join` before joining, `/markets` otherwise.

## Layout of `src`

| Path | What |
|---|---|
| `main.tsx`, `Bootstrap.tsx`, `App.tsx` | entry, loading the configuration, providers |
| `config/` | the `/config.json` loader and its checks, the configuration context |
| `auth/` | OIDC client settings, auth context, reading the token, access rules |
| `routes/` | route table, router, guard |
| `components/` | the signed-in layout, the frame without a session, the status line |
| `pages/` | the shell's own pages and the placeholder |
| `lib/` | the tab title hook |
| `styles.css` | all styling, light and dark, phone width; no inline styles |

## Dependencies

All pinned to exact versions in `package.json` (`.npmrc` has `save-exact`), with `package-lock.json`; versions taken
from the npm registry on 2026-11-11. TypeScript stays on 6.0.3: typescript-eslint 8.72 supports TypeScript only below
6.1.0, so 7.0 is out of its range.
