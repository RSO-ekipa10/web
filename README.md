# web

The browser app of **Chance**: a React single-page app built with Vite and TypeScript. Users sign in with OpenID
Connect at the identity provider, and the app lives on the same origin as the API (ADR-024, requirement 15): the
gateway serves it as the backend of `/` (Service `web`) and routes `/v1/...` to the services.

## What it holds

| Area | Pages | Status |
|---|---|---|
| Shell | sign-in and sign-up at the identity provider, menu by role, "not allowed", "page not found", login callback, API client | done |
| Tenants | profile with every membership, join with an invite code or a share link, a new organization, switching between organizations; platform admin (tenants, suspend and reactivate), tenant admin (invites, members and roles); the banner of a suspended organization | done |
| Payments | wallet (balance, deposit, withdraw) and the two return pages of the payment provider | done |
| Trading | the balance in the header and on the wallet; buying and selling YES or NO on a market's page; portfolio (balance, positions with their current price and value, trades, payouts, funded markets) | done |
| Markets | market list with prices, a tenant admin's draft form, one market with its price chart, open, close and resolve and its share links; the page a share link opens | done |
| Audit | audit log of the organization: the entries newest first, a filter, each entry's details, the check of the hash chain, the export as CSV or JSON Lines through the audit-export function where one is configured | done |
| Market-data | market overview: the price of each market, its change and its line over 24 hours or 7 days | done |

## Run locally

Node.js 24 or newer. Locally the app uses the same pieces as the other repositories: Keycloak from
[`identity`](https://github.com/RSO-ekipa10/identity) (`docker compose up -d --build` there; port 8081, realm imported with
`CHANCE_WEB_URL=http://localhost:5173`) and a gateway on `http://localhost:8000` that routes `/v1/...`.

```bash
npm ci
npm run dev        # http://localhost:5173; fixed, because the realm and payments name this port
```

The dev server forwards `/v1` and `/checkout` to the gateway, so the browser sees one origin, as in the cluster; for
another gateway, start it with `GATEWAY_URL=http://host:port npm run dev`. The sign-in goes to Keycloak directly, at the
`issuer` of `public/config.json` (`http://localhost:8081/realms/chance`). PKCE only works in a secure context, which
means https or `localhost`.

The first three are the checks of the pipeline; the image build only bundles (`npm run bundle`, see
[Serving it](#serving-it)).

```bash
npm run lint          # ESLint with type information and the React hooks rules
npm run typecheck     # strict tsc, no output
npm test              # Vitest in jsdom; -- --coverage adds the 80 % gate on src
npm run build         # type check, then the Vite build into dist/
npm run preview       # dist/ on :4173, with the same forwarding
```

Tests need no network: every API call goes to a mock (MSW) that checks the request and its answer against the copies of
the services' contracts, and an unexpected request fails the test. The audit-export function has no copy here:
`tests/audit-export.test.tsx` pins the export's request to the function's contract (address, parameters, format,
token) and answers as the function does.

## Contracts

`contracts/` holds copies of the OpenAPI files of `tenants`, `payments`, `audit`, `trading`, `markets` and `market-data`,
taken from those repositories. Every mocked request and answer in the tests is checked against them, so a page cannot call a route, send
a field or read an answer the service does not have. When a service changes its contract, copy the new file here; a
test compares each copy with the service's file when that repository sits next to this one. `markets` and `market-data` both
have a `listMarkets` and a `getMarket`: in the tests the plain id means the one of `markets`, and `market-data:listMarkets`
the other.

`market-data.graphql` is the schema of market-data's GraphQL endpoint, copied and compared in the same way. The tests' endpoint
(`tests/support/graphql.ts`) runs each query against it and refuses one that is deeper, costlier or reads more often than
market-data allows.

## API client

`src/api/client.ts` is the one way the pages call the services (`useApi()` gives the signed-in user's client):

- the access token as a Bearer header, a new `X-Correlation-Id` per request, no cookies and no cached answers;
- a 401 renews the session once and sends the request again; a second 401 ends the session;
- a request ends after 35 s without the whole answer, a little later than the gateway gives up on a service (30 s), so
  only a connection that hangs gets there; the export of the audit log may take 240 s, as its function takes up to 220;
- an answer that is no success becomes an `ApiError` with the RFC 9457 problem's title, detail, code, fields at fault,
  `Retry-After`, correlation id and the members a service adds to the problem (`extensions`, such as trading's
  `maxAmount`); an answer without a problem (a gateway's error page) gets words by its status; `ProblemDisplay` shows
  it, never raw JSON;
- buys, sales, deposits and withdrawals send an `Idempotency-Key`; the forms that send one (buy, sell, deposit, withdraw) get it from
  `useIdempotencyKey(scope)`, which also keeps it across a reload ("One key per attempt" below);
- `ApiError.outcomeUnknown` says that a change may have been made although it failed: no answer, a success the app cannot
  read, a `5xx` without a code (the gateway's `502` and `504`) or with `internal_error`, `database_unavailable`,
  `deposit_busy` or `withdrawal_busy`. Any other code is a refusal, such as markets' `502 funding_rejected`;
- `request()` also returns the status and the headers, e.g. the `Location` of a `202`; `file()` does the same for an
  answer that is a file, with its body as it came;
- a path that is an absolute address goes out without `apiBase`, with the same token: that is how the audit page
  reaches the audit-export function on its own origin.

## Runtime configuration

The same image runs in every environment because the settings are not built in: before it starts, the app fetches
`/config.json`, which is served next to its files, and checks it (`src/config/runtime-config.ts`). None of the settings
is secret. When one is missing or wrong, or the file does not come within 10 s, the app stops, says why and offers to
read it again.

| Setting | Required | Default | What it is |
|---|---|---|---|
| `issuer` | yes | none | The Keycloak realm that issues the tokens, e.g. `https://chance.example/realms/chance` |
| `clientId` | no | `web` | The realm's public client for this app |
| `apiBase` | no | `""` | A path put in front of every API path, e.g. `/edge`; empty is the normal case. The API is always on this origin: the page's policy allows calls to no other |
| `depositSuccessPath` | no | `/deposits/success` | Where the payment page returns the buyer after paying; the path of payments' `DEPOSIT_SUCCESS_URL` |
| `depositCancelPath` | no | `/deposits/cancelled` | The same after declining; the path of payments' `DEPOSIT_CANCEL_URL` |
| `auditExportUrl` | no | none | The audit-export function, e.g. `https://chance-audit-export.example/api/audit-export`, without a query, a fragment or a user. It gets the user's token, so it is `https`, or plain `http` on `localhost` or `127.0.0.1` for a local function host (the chart takes `https` only). The audit page offers its Export only when it is set; its origin joins `connect-src` when the container starts; `public/config.json` leaves it out |

## Sign-in and roles

- **Flow.** Authorization code with PKCE (S256) against the realm `chance` and its public client `web`, with
  [oidc-client-ts](https://github.com/authts/oidc-client-ts) 3.5.0. For the response type `code` the library makes a code
  verifier and sends its S256 challenge; `signinSilent` uses the refresh token when there is one; `signoutRedirect` drops
  the stored user and sends `id_token_hint` and `post_logout_redirect_uri`. A test builds a real sign-in request from our
  settings and checks the challenge.
- **Sign-up.** The sign-in page offers "Create account" next to "Sign in". It is the same authorization request with
  the OpenID Connect parameter `prompt=create` (`login(returnTo, { create: true })`; the library takes `prompt` as an
  argument of `signinRedirect`), for which Keycloak shows its sign-up form for the client `web` instead of the login
  form; the realm allows registration and verifies the e-mail address. The form asks for no password: Keycloak mails
  the new address a link, asks for the password in the tab the link opened and then sends that tab to
  `<origin>/auth/callback`, so the app has no sign-up page or callback of its own. The page says so in one line,
  because only a confirmed address can create an organization. The new user has no organization yet; `/` leads to the
  join page.
- **The mail link in a new tab.** A mail program usually opens the link in a new tab. Keycloak's session cookie is
  shared by the browser's tabs, the login state (the PKCE verifier and the page to return to) is not: it is in the
  `sessionStorage` of the tab that asked, so the new tab's callback names a state it does not have and cannot be
  redeemed. For that one case (a code, a state the tab does not know, no session in the tab) the app starts a plain
  sign-in, which Keycloak's session answers at once with a new code: the new tab signs in by itself and lands on the
  start page, because the page asked for was in the other tab's state. The first tab can be closed. It happens at most
  once per tab and never without storage (`chance.callback-signed-in-again`), so a callback that keeps failing does
  not loop; a second one, an error answer and every other failed callback show the sign-in error page. Followed in the
  tab that asked, the link comes back like any login, to the page asked for.
- **Return addresses.** `<origin>/auth/callback` after the login, `<origin>/` after the logout; the realm allows
  `${CHANCE_WEB_URL}/*`. The page to return to travels in the login state, so only a path of this app is accepted.
  Back from the app can return to the identity provider, which then sends its old callback again with a state the tab
  has spent; a step sent again after its sign-in finished (the organization picker clicked twice, for example) is
  answered `temporarily_unavailable` with `authentication_expired`. Neither is an error while the stored session is still valid:
  the app goes on with that session, to the page the tab's latest sign-in was headed for. Any other failed callback
  shows the sign-in error page, also with a valid session.
- **Back after a switch or a sign-out.** A browser may bring the page back as it was left, with what the other
  organization or user saw. The document is `no-store`, which keeps it out of that cache in Firefox. Chrome may keep it
  all the same, so the app looks as well: when the tab's session is another one by then, the page is emptied and loaded
  again, and a request it sends in the moment before gets no token.
- **Where the tokens live.** In `sessionStorage`, the library's user and its short-lived login state alike; never in
  `localStorage`. A lint rule forbids the name and a test checks where the library writes. The access token lives five
  minutes, and `AuthProvider` renews it with the refresh token when the library says it is about to run out. The realm
  rotates refresh tokens and takes a used one once more (for a renewal whose answer was lost), so every renewal
  (start, a token request, a session refresh, the expiring token) goes through one shared call, and the library's own
  renewal timer is off. A refused renewal ends the session, but often not the one at Keycloak: a duplicated tab copies
  the refresh token, and once both have renewed with it, the next renewal ends what every tab got from that session.
  So when the token runs out (or a request needs a new one) the tab signs in once by itself, for its organization and
  back to its page, with `prompt=none`: Keycloak answers from its own session or not at all, never with a form. If it
  does not, or the next renewal is refused as well, the sign-in page says that the session has ended; a renewal that
  works allows the next try (`chance.signed-in-by-itself`). The same when Keycloak's session is somebody else's by then,
  who signed in in another tab: a tab never turns into another user's by itself. A renewed token that lost the role in the tab's
  organization is answered in the same way. A renewal that got no answer says nothing about the session, so it is
  tried again (`src/auth/renewal.ts`): twice within 4 s when somebody waits, five times within 47 s for the one that
  starts a minute before the token ends, each pause shortened at random. The end of the token waits for a try that is
  still under way, and a page loaded during the outage keeps the stored session for the next load.
- **A share link through a sign-in.** The address of a share link is `/share#<token>`, and the token is a secret: whoever
  has it has the link. The browser sends no server what follows the `#`, and the app sends the token in request bodies
  only. `ShareLinkProvider` (`src/share/`) reads it once, takes it out of the address at once (the history entry is
  replaced) and keeps it in memory. While the link's page or the callback of a sign-in is open it also rests in the
  tab's `sessionStorage` (`chance.share-link`), which brings it through a sign-in, a switch of organization and a
  reload; every other page clears it. The login state holds only `/share`, never the token. A sign-in that failed goes
  back to the link when it is tried again. The mail link of a sign-up in a new tab has no way to it, so the page asks to
  open the share link once more there.
- **Limits.** The library waits for the identity provider without a limit unless it is given one: 10 s per request here,
  then the sign-in error page, or a line above the buttons when the sign-in could not start. A switch of organization that
  cannot start says so as well, under the select or over the list.
- **What the app reads from the token (token contract v2).** One organization per token: its alias in the `organization`
  claim is the tenant (two organizations are refused, as the services refuse them), and the tenant role is the one group
  the user has there, `/tenant-admin` or `/trader` in `organization.<alias>.groups`. `platform-admin` is a realm role in
  `realm_access.roles`; a realm role named `trader` or `tenant-admin` counts for nothing. The browser does not check the
  signature: what it reads only shapes the menu, and every service verifies the token itself. A new user has **no app
  role until the first invite code is accepted**; the join page is open to everyone except a platform admin, because an
  invite adds a further organization. The first sign-in asks for the plain scope `chance-organization`. The realm asks
  for the password before the organization, so the first token of a member of several organizations names none; the app
  then signs in once more in the same session, and Keycloak shows its picker without asking for the password again. It
  asks once per user and tab (`auth/organization-picker.ts`), so coming back without a choice does not loop: the
  header's select then says "Choose an organization". Signing out forgets that it asked, and so does a sign-in that
  could not start: the next page asks again. It does not ask from a join or a new organization on until the page after the profile it opens: the profile moves the session itself, and
  only one sign-in may start. Nor does it ask on the page of a share link, which names its organization.
- **One more sign-in by name.** When the token of a plain sign-in names an organization (the only one, or the one picked),
  the app signs in once more with `chance-organization:<alias>` before it shows a page; Keycloak's session answers without
  a form. A session of the plain scope would lose its role at the first renewal after the user joins another organization,
  on a phone for instance: Keycloak then names the old one without the group. One asked for by name keeps it. If the second
  sign-in cannot start, the app goes on with the first session.
- **Two tabs, two organizations.** Keycloak holds one session for all tabs of a browser and puts the organization of the
  latest sign-in, whichever tab made it, into every later renewal. So when one tab switches, the next renewal of another
  one (within about four minutes) names both organizations, with the role of the wrong one. Each tab therefore remembers
  its own (`chance.tab-organization` in `sessionStorage`, `auth/tab-organization.ts`), and a stored or renewed token that
  names any other makes it say "Another tab has moved on" in place of its page, with a button that signs in by name and
  comes back to the same page. It never goes back by itself: the other tab would be left behind next, and so on in turn.
  Until then no request goes out with such a token, so nothing meant for one organization reaches another one, and the
  `Idempotency-Key` of a purchase, a deposit or a withdrawal without an answer stays.
- **After joining.** The database knows the new membership at once, the identity provider a moment later (tenants
  writes it there in the background), and the token only after a renewal. The profile page therefore waits while
  `GET /v1/me` says `identityPending`, then renews the session once if `tokenNeedsRefresh`; it never renews in a loop.
  After a join or a new organization the token still names the old organization (or none), so as soon as the list of
  memberships has the new one and no longer says `identityPending`, the profile signs in again for it and comes back,
  after a join with a share link to `/share/ready`, which opens the market.
  tenants answers an invite of an organization the user is in already exactly like a join; the join page tells the two
  apart from the memberships it knew before, and then only offers the switch.
- **Organizations and the switcher.** A user can belong to several organizations, with a different role in each.
  `OrganizationsProvider` in the signed-in layout reads every page of `GET /v1/me/organizations` once, again after a
  join or a new organization, and while it says `identityPending` every 5 s (about 2 minutes at most, then the profile
  has a button for it), every second for the first five reads after a join or a new organization. The header names the session's organization, or offers a
  select of every membership with its role, which waits for a button when the choice was made with a key; the profile lists them with role, status and the date joined, and a Switch
  button for each other one. Switching signs in again with the scope
  `chance-organization:<alias>`, so the token names that one; Keycloak's session answers without a form and the browser
  comes back to the same page, or to its list from the page of one market or the return page of a deposit, which the
  other organization does not have. The refresh token keeps the scope it was granted, so the choice survives the
  renewals. Keycloak refuses a switch in one of two ways: an alias it has no organization for is the error answer
  `invalid_scope`; for an organization the user is not a member of (any more) it asks for the password again and then
  leaves the scope out, so the token names no organization. Either way the session stays where it was (the stored one
  is put back: its refresh token still names that organization, and one that ran out meanwhile is renewed), and the
  page it comes back to says so: "Could not switch to <name>: you are not a member of it any more." The name comes
  from the login state, which carries the organization's alias and name. While the identity provider lacks a
  membership, it would refuse a switch to it, so every switch waits. A
  suspended organization is offered too, marked as suspended: its members still read and withdraw there (ADR-066), and
  the session never moves into one by itself after a join.

## Routes and access

`src/routes/route-table.tsx` is the one list of pages. The router, the menu and the guard all read it, so a page hidden
from the menu is refused at its address as well ("Not allowed", with a link to the join page for a user without a
tenant). The API stays the real check.

| Address | Who | Menu entry |
|---|---|---|
| `/profile` | any signed-in user | Profile |
| `/join` | any signed-in user except a platform admin | Join an organization |
| `/organizations/new` | any signed-in user except a platform admin | New organization |
| `/markets`, `/markets/:marketId`, `/portfolio`, `/market-data` | trader or tenant admin, in a tenant | Markets, Portfolio, Market data |
| `/wallet`, the two deposit return paths of the configuration | trader or tenant admin, in a tenant | Wallet (return pages: none) |
| `/organization/members`, `/organization/invites`, `/audit` | tenant admin, in a tenant | Members, Invites, Audit log |
| `/platform/tenants` | platform admin | Tenants |
| `/share` | everybody, also without a session | none |
| `/share/ready` | any signed-in user | none |

No page may begin with `/admin`, `/v1`, `/realms`, `/resources` or `/checkout`: the gateway closes the first and gives the
others to someone else, so such a page opens from the menu, but not after a reload.

`/` leads to the first page that fits: the tenants for a platform admin, `/join` before joining, `/markets` otherwise.

The menu shows a user's entries in groups, in this order: Trading (markets, portfolio, market data, wallet), Organization
(members, invites, audit log), Platform (tenants) and Account (profile, join, new organization). On a wide screen it is
a sidebar; on a narrow one it folds behind a button, and closes on any move to another page or on Escape.

## Pages

How the pages of the tenants, payments, trading, markets, market-data and audit services work: each reads and writes through the API client,
shows a failure with `ProblemDisplay`, checks a form against the contract's limits before sending it, and keeps its
buttons off while a request runs. A form or a question that takes the place of a button takes the focus and gives it
back on Cancel, Escape or the answer (the row's or the section's own control when that button is gone, the market's name when a resolution takes the whole section), so the keyboard
never falls back to the start of the page (`lib/focus.ts`). A page that breaks while it renders is replaced by a message
with a second try (`PageBoundary` in `routes/RouteView.tsx`); the menu and the other pages go on.

| Page | Address | What it does |
|---|---|---|
| Profile | `/profile` | Name, user id, the session's organization (name, slug, id) and role from `GET /v1/me`; "Your organizations": every membership with its role, status, date joined, "Current" or a Switch button (a suspended one included); after a join or a new organization, a line with its name and the role, and the session moves into it once the identity provider has it (a Switch button instead for a suspended one, after an invite of an organization the user was in already, when the memberships could not be read before the join, when the sign-in does not start, or when the page comes back through Back after the move); a token without an organization still shows the one of the database by name, and a platform admin, who can neither join nor create one, is told so instead of being offered both; waits while the identity provider catches up (every 5 s, about 2 minutes), then renews the session once; offers "Check again" and "Refresh your session" when the wait runs out or the token still differs |
| Join | `/join` | `POST /v1/invites/accept` with the code a tenant admin handed over (16 to 128 characters, checked first; it goes in the body, never in an address); the Join button waits until the memberships are read, so a repeated join is told apart; a refusal shows the service's detail without the status' bare reason phrase, and what to do after a 404, a 410 or for a suspended organization; a join opens the profile, which moves the session into the organization |
| New organization | `/organizations/new` | `POST /v1/tenants`: name (1 to 100 characters) and a slug proposed from it (editable, checked first); the creator is its tenant admin, so the profile then waits for the identity provider as after a join; refusals in the service's words with what to do (verify the address, the limit of organizations, a taken slug, the wait of a 429 or 503). After an answer that leaves the outcome unknown the page reads the memberships and goes on with the organization when they have it; otherwise it says that the outcome is not known yet and that the same slug can safely be sent again, since a slug exists once. A `slug_taken` or a reached limit is checked against the memberships in the same way, so the repeat finds what the first try made |
| Tenants | `/platform/tenants` | All tenants or those of one status, oldest first, 20 per page with "Load more tenants", each with its creator, member count and status; Suspend asks for a reason (1 to 500 characters) and `POST /v1/tenants/{id}/suspend`s it, Reactivate sends `POST /v1/tenants/{id}/reactivate`; the row shows the answer |
| Invites | `/organization/invites` | Names the session's organization under the heading and creates an invite for it (role, 1 to 100 people, 1 to 720 hours; a trader for a week by default) and shows its code once, with a copy button; a refusal for a stale session (403, 404) points to the profile; off, with a note, while the organization is suspended. "Open invites" lists the ones that still let somebody in (`GET /v1/tenants/{id}/invites`, oldest first: role, places left, who made it, when it expires), each to revoke after a question (`DELETE /v1/tenants/{id}/invites/{inviteId}`), also while the organization is suspended. The list is read again after every answer to a new invite: one whose answer was lost is there without its code, to be revoked |
| Wallet | `/wallet` | The balance and what may be withdrawn (read again as a withdrawal moves on), and what the balance is about worth in dollars, pounds and francs (nothing while payments has no rates); deposit and withdraw, an amount in credits (1 to 1,000,000) with its value in euros under the field; a withdrawal above the withdrawable credits is refused before it is sent, one withdrawal runs at a time and each one stays listed; after a lost answer the page says that the outcome is not known yet and that the same amount can safely be sent again, and a withdrawal then stays listed until that is done or the user forgets it; no deposit while the organization is suspended, and plain words when payments has paused new deposits or withdrawals, or when too many deposits wait for their payment (with a link to the one this tab started last, while it is open) |
| Portfolio | `/portfolio` | The balance, what may be withdrawn, "Your markets" (question linked to its page, YES and NO shares, current price, estimated value, status, close time), the newest 20 trades (bought or sold, shares, average price, credits paid or received), "Paid out to you" (winnings, refunds and returned funding, the newest 20; "Nothing won" for a lost position) and, for a tenant admin, "Markets you funded" (funding, what came back), from trading's portfolio; amounts and shares with two decimals, rounded down, and what may be withdrawn printed like the balance. The prices come from market-data in one request for at most 100 markets (`GET /v1/market-data/markets?ids=...`), which also gives the questions of the trades and payouts; a value is the shares at that price and is called an estimate, since a sale takes the offers there are, and their sum shows only when every market has one. A market resolved `INVALID` has no value. When market-data does not answer, the page says so and shows everything but the prices, with the market id for a question nobody knows |
| Markets | `/markets` | The open, closed and resolved markets of the session's organization, named under the heading, from `GET /v1/market-data/markets`, newest first, 20 per page with "Load more markets": question (linked to its page), status ("Trading ended" for an open market past its close time), close time, YES price ("-" once resolved as `INVALID`) and the credits traded; "Show" narrows the list to one status. A market just opened is missing until market-data has heard of it, usually a moment later. When market-data does not answer within 5 s, or with a `5xx`, the list comes from `GET /v1/markets` without the two columns and says so. A tenant admin also sees the drafts and the markets being opened, with their funding, which only the markets service has; a tenant admin's "Make a market" opens the draft form (question 10 to 200 characters, description up to 2,000, close time at least 5 minutes and at most 366 days ahead in the browser's own zone, starting price of YES 0.01 to 0.99, funding 100 to 100,000 credits, and for good who may share the market by link and whom such a link may be for), checked first; `POST /v1/markets` then opens the draft's page; after an answer that leaves the outcome unknown the form stays, says so and shows the drafts, read again, since a second try would make a second one; the service's field errors show under their fields; Cancel or Escape closes the form and puts the focus back on its button; while the organization is suspended the button is off, with a note |
| Market | `/markets/:marketId` | One market from `GET /v1/markets/{id}`: question, description, status (with the outcome once resolved), close time, starting prices of YES and NO, funding and the dates; until it opens the starting price also as a bar, from then on the price panel ("Price of a market" below); a link with an id that is no UUID gets "Market not found" without a request, and a trader gets it for a draft and buys and sells shares while it is open and before its close time. Past the close time trading takes no buys or sales although markets still says "open": the page shows "Trading ended", hides the balance, the shares held and both forms (also after a `409 market_not_open`, when it reads the market again and the notice in its place takes the focus; an order or a sale whose answer was lost stays, also after a reload) and tells the trader that the market closes by itself (markets looks for such ones every 15 s) and a tenant admin resolves it next; once it is closed or resolved, that each winning share pays one credit into the balance, or for the outcome `INVALID` that what was paid, less what sales brought, comes back, cut for everyone alike when the market holds too little. A tenant admin, who does not trade, is told so on an open market and runs it, each step confirmed first: Open (only the draft's creator, whose credits fund it; a 202 "opening" is read again every 2 s for a minute, then every 15 s, also after a failed read; not once the draft's close time has passed, when markets refuses it and the page says to make a new one), Close trading, Resolve as YES, NO or INVALID (for a question that cannot be answered: the confirmation says that trading cancels the market and refunds each trader what they paid less what their sales brought; past the close time with a hint that the market closes by itself, or at once with the button); refusals with what to do (too few credits, with a link to the wallet; a funding trading refused; a changed state, after which the page reads the market again; a missing right, with who may do it; a suspended organization); after an answer that leaves the outcome unknown the page says so, reads the market again and tells once it has moved on, and the same action may be sent again, since it is never carried out twice (when the repeat finds the market in another state, it says that the market has changed); while the organization is suspended the actions are off, with a note. From the moment the market opens, whoever its sharing policy names finds "Share this market" there |
| Market data | `/market-data` | The open, closed and resolved markets, newest first, 10 per page with "Load more markets": question (linked to its page), status, close time, YES price, its change over the last 24 hours or 7 days (since the opening for a market opened later; none for a resolved one, whose price is what a YES share paid, or "-" when it was resolved `INVALID`) and the price over that time as a small line from 0 to 1 credit, with its two ends in words for a screen reader. Each page is two queries of `POST /v1/market-data/graphql`, written by hand without a GraphQL library: the markets, then all their histories (15-minute intervals for a day, 4-hour ones for a week, so ten fit in the cost market-data allows). A history that fails, or takes longer than 5 s, leaves its market without change and line and shows the reason; "Read them again" asks for the failed ones alone and keeps the list; a refusal of the whole request shows the service's words and wait |
| Shared market | `/share#<token>` | What a share link shows of its market (`POST /v1/shared-markets/lookup`, the token in the body): question, organization, status, close time and whom the link is for, then the one thing the visitor can do next. Without a session: sign in or create an account, for a link that is not for everyone without a word about the market. A member of the session's organization opens the market, and a trader reads that only the credits held in that organization count; for a market that is not open or an organization that is suspended the page says so. Somebody who is no member joins with one button (`POST /v1/share-joins`, as a trader); the profile then moves the session as after an invite code and goes on to `/share/ready`. A member whose session is in another organization, or in none, switches and comes back to the link: the page finds the membership in the user's list, and for a members' link asks tenants, whose answer to such a join writes nothing. Otherwise it says that the link is for members or for chosen e-mail addresses only, and whom to ask; a platform admin, who joins no organization, needs another account. A link that expired, was revoked or never existed gets one answer, an address without a whole token no request |
| After joining by link | `/share/ready?organization=...&market=...` | Names the organization the session is in now, opens the market and says whose credits count; when the session is in another organization after all, it points to the profile instead |
| Deposit return | the two return paths of the configuration | Where the payment provider sends the buyer back; reads the deposit every 2 s until it succeeded or failed, and offers "Check again" after 2 minutes |
| Members | `/organization/members` | The members of the own tenant page by page, the user marked; a role change per row, with the service's reason when it refuses; the only tenant admin's own picker is disabled with a note (asked with `role=tenant-admin&limit=2`, again after every change); no role change, with a note, while the organization is suspended |
| Audit log | `/audit` | The log of the session's organization, named under the heading, from `GET /v1/audit`, newest first, 50 per page with "Load older entries": number, time, the event in words over its type ("Market opened" for `si.chance.markets.MarketOpened.v1`; a type of another shape as it came), subject and actor; Details opens a row with the correlation id, the request that caused the event, event id, source, time recorded, both hashes and the event's data as JSON. The filter (event types, from, to, subject, actor, correlation id) is checked first (at most 20 types of at most 255 characters, an end not before the start) and sent only on Apply, every filled field together; From and To are in the browser's own zone and To takes its whole minute; Apply reads again even with the same filter, Clear empties it; an empty log and a filter that matches nothing say so in different words. "Check the log" asks `GET /v1/audit/verify`, only on request since audit reads the whole log for it: intact with the number of entries read, or broken with the number of the first entry that does not fit; a `503 verify_busy` shows its wait, and the next press checks again. Audit reads a long log in pieces, so the page asks for one after the other (`after` and `hash` from the answer's `next`), says how many entries are in order so far and ends at the first broken piece; Stop ends the check, and after that or a failure Go on takes it up where it was. Where `auditExportUrl` is set, Export asks the audit-export function (`GET /api/audit-export` with `format=csv` or `jsonl` and the applied filter, not what is only typed) for every matching entry as one file and saves it under the name the function gives, or `audit-<organization>-<UTC day>.<format>` when the browser may not read it; a file cut at the function's row cap is saved and called incomplete, and one whose `X-Export-Truncated` cannot be read (the function app has to expose it) is never called complete; a refusal shows the function's problem with its reference, a `504` advises a narrower filter; leaving the page drops an export still on its way |

An invite code or a share link comes back from the service once and is stored only as a hash, so `OneTimeCode` shows it
with a copy button until the user closes it. Where the browser refuses its clipboard, or has none (a page without
HTTPS), the text is selected and copied with the old command (`lib/clipboard.ts`). Lists follow the cursor the service
hands out (`lib/use-paged-list.ts`): reloading or leaving the page cancels the page still on its way, so a late answer
never lands in the wrong list.

**Share links.** The part of a market's page that makes links stays closed until it is asked for, so a visit that only
trades costs no list. It offers the types of link the market's policy allows (`linkTypesFor`): for members, for chosen
people (up to 50 addresses, also pasted from a mail program with the names; only an account with such an address
confirmed can use the link, and nobody gets a mail) or for everyone. A link works for a week unless another time is
chosen. The new link, `/share#<token>` on the app's own origin, is on the page once and stored nowhere; a device with its
own list of apps to share with gets a button for it. Below are the links made so far, a trader's own or, for a tenant
admin, all of the market's, each to revoke after a question. After every answer to a new link the list is read again: a
request whose answer was lost may have made one too. A suspended organization makes no links but can still revoke them.

**Deposit.** `POST /v1/deposits` answers with the provider's payment page; the deposit id is kept in the tab's
`sessionStorage` and the browser goes to the page (only an `http` or `https` address is opened). The webhook settles the
deposit a little after the payment, so the return page reads it until it is final. An answer without a payment page yet
keeps the key, so the next press finishes the same deposit; Back from the provider makes the form usable again. While
the session's organization is suspended the form is off: the banner promises reading and withdrawing only.

**Withdrawal.** `POST /v1/withdrawals` answers `202` while under way and the form follows the status every 2 s until it
is paid out, rejected or refunded (a failed payout is refunded, so it is not final). One at a time: the button waits
until the page no longer follows the last one (it is final, or its reads stopped; a read tried again after a `503` still
counts as following), the amount empties after each accepted one, and every withdrawal of the visit stays listed. A
`409 insufficient_credits` or a `503 trading_unavailable` is stored by the service as a rejected withdrawal, so the
next try gets a new key; after a `409` the balance is read again, since it moved elsewhere.

One whose answer was lost stays listed, also after a reload, with a button that sends the same amount again under its key and
one that forgets it. The service answers a repeat with the first withdrawal and does not mark it, so the page does: "This is the
withdrawal you sent before, not a second one." The next press makes a new one. The first try may have taken the credits
already, so a repeat goes out even when the balance is lower than its amount by now. Once the key is gone (settled meanwhile,
or older than a day) nothing is sent: under a new key it could be paid out twice.

**One key per attempt.** The key stays while the same request is sent again after an answer that leaves the outcome
unknown (`ApiError.outcomeUnknown`) or asks to come back (`429`, `503`), so the service finishes the first try instead of
making a second deposit or withdrawal: a `504` only says that the gateway stopped waiting. Any other refusal, or another
amount, gets a new key. Once an outcome is unknown, a repeat refused before the service looked for the first try (a `401`,
the gateway's `429`, `tenant_not_ready`) keeps the key as well: it says nothing about that try. A failed status read that may pass is tried
again after the interval or the `Retry-After`, whichever is longer; any other failure (a `404`) stops the reading.

A key outlives a reload too. Before the request goes out it is stored in the tab's `sessionStorage` as
`chance.pending-key.<user>.<tenant>.<scope>`, so nobody else who signs in here and no other organization gets it, and it goes once an
answer settles the attempt. Each form stores its newest five attempts (one that is known to have changed nothing makes room first), and
a key is used for a day after its first request. What is stored is checked before it is used, and when the storage is off, full or damaged
the form works as before and keeps its keys as long as the page stays open.

**Balance.** A trader or tenant admin sees the balance of the session's organization in the header, from
`GET /v1/trading/portfolio?limit=1` (the header shows no lists). It is read again on every move to another page and
whenever a page reports that credits moved (`components/BalanceContext.tsx`): at every status of a withdrawal and after
a withdrawal refused for too few credits. Trading credits a deposit from the payments event, and funds or settles a
market from the markets events, a moment after those services answered; so after a deposit succeeded, a market was
opened or resolved, the balance is read again at 0, 0.5, 1.5, 3.5, 7.5 and 15 s until it differs from the one shown.
Amounts arrive in micro-units (1 credit is 1,000,000) and are printed with two decimals, rounded down so nothing shows
more than is held, with integer arithmetic, never through a float.

**Price of a market.** Once a market has opened, its page shows the YES and NO price, the credits traded and the last trade
(`GET /v1/market-data/markets/{id}`) over the price history (`.../history`, every page of the newest 1,000 intervals of 1 minute
to 1 day, 1 hour at first). The chart is an SVG of our own, a line from 0 to 1 credit that moves within an interval with trades and
stays level in between; a screen reader gets it as a sentence, and "Show the numbers" opens a table of the newest 50 intervals.
market-data trails the other services by a moment, so a market it does not know yet, or still has as open after it was closed
or as closed after it was resolved, is asked for again every 500 ms, five times in all, and then on request; the panel then
says that the price shown is from before the change. A failure is shown in the panel only: buying and the admin's actions do not need it, and the
price stays when only the history fails.

**The chart after a trade.** Trading answers a buy or a sale with its `tradeSequence`. The price and the history are then read
with it as `afterSequence`, which market-data answers with `409 updating` until it has the trade, so the chart never shows a state
without it as the new one. The page asks every 500 ms, five times in all; the price from before the trade stays meanwhile. Then it
reads once without `afterSequence`, since a trade may never arrive there, and shows the newest price there is. It says that the
chart is still being updated, that the trade is made, and offers to read again.

**What a trader holds.** While a market takes trades, its page shows a trader the balance and the YES and NO shares held in it
(`GET /v1/trading/portfolio?limit=1`, whose positions come whole), read again after each trade.

**Buying.** A trader picks YES or NO and whole credits (1 to 1,000,000; 10, 20, 30 and 50 are one tap away, as the
market maker's offers on a market funded with 1,000 credits take about 60 a side) and asks for a quote
(`GET /v1/trading/quote`: shares, average price, cost, and what the shares pay if the side wins); the quote holds only
for that side and amount. Buy sends `POST /v1/trading/orders` with an `Idempotency-Key` ("One key per attempt") and `maxAveragePriceMicro`, the quoted
average plus 1 % rounded up, so trading refuses instead of charging more when the offers moved; the form then shows the
new quote to buy at. Any other refusal removes the quote. Too few credits, a market that is no longer open (the page
reads it again) and a suspended organization are explained; for too little liquidity the form names the `maxAmount`
trading sends ("At most 62 credits can be bought right now") and quotes that amount on request. While the organization
is suspended quotes still work but Buy is off. After a buy the new balance and position show and the header reads the
balance again. Shares print rounded down to two decimals, prices to the cent, the price limit to four decimals rounded
down, so it never reads higher than the limit sent.

**A lost answer.** When the outcome of an order or a sale is unknown (`ApiError.outcomeUnknown`), the form never says "Nothing
was bought". It lists the order as not known yet, reads the balance and the shares again, and offers "Send the same order again":
the very same request under the same key, also after the trader has asked for other quotes. Over such a quote it says whether
buying at it is the same order, which is never carried out twice, or another one, with a warning that the earlier one may have
gone through. The answer to the repeat settles it: a `200` says that the first try had gone through and nothing was bought
twice, a refusal that nothing was bought. When trading ends meanwhile only the quote forms go: the order stays with its button,
since trading still answers a repeat.

The order also outlives the page ("One key per attempt"): after a reload, or back on the market's page, the form offers it exactly as it
was sent, with its side, amount and price limit, one that was still on its way included. It never calls it failed, and the trader can
send it again or forget it. That holds as well when the market has stopped trading meanwhile: the panel then shows only such orders and
sales. When the key is gone by the time of the repeat (a day has passed, or the answer came after all), the form sends nothing and
points to the portfolio, since a new key could make a second order.

**Selling.** The same two steps, in shares: the trader types how many (up to six decimals; "All YES shares" fills in every last
one) and asks for a quote (`GET /v1/trading/sale-quote`: average price and what comes back). Sell sends
`POST /v1/trading/sales` with its own `Idempotency-Key`, kept as for a buy, and `minProceedsMicro`, the quoted proceeds less 1 %
rounded down, so trading refuses instead of paying less; the form then shows the new quote. More shares than the page knows
to be held are refused before anything is sent; while the portfolio cannot be read, trading decides. For too little
liquidity the form names the `maxSharesMicro` trading sends and quotes that on request. Shares that would bring nothing
cannot be sold. After a quote or a trade the focus goes back to the form's quote button if it was lost.

Polling is tested with fake `setTimeout` (`tests/support/clock.ts`), so no test waits for real seconds.

## Layout of `src`

| Path | What |
|---|---|
| `main.tsx`, `Bootstrap.tsx`, `App.tsx` | entry, loading the configuration, providers |
| `config/` | the `/config.json` loader and its checks, the configuration context |
| `auth/` | OIDC client settings, auth context, reading the token, access rules |
| `routes/` | route table, router, guard |
| `api/` | the API client, its typed errors, the context that hands it to the pages; `tenants.ts`, `payments.ts`, `trading.ts`, `markets.ts`, `market-data.ts`, `market-data-graphql.ts`, `audit.ts`, `auditExport.ts` (the audit-export function) |
| `organizations/` | the user's memberships for the signed-in frame (`OrganizationsProvider`, `useOrganizations`, `useCurrentSuspended`), the page a switch comes back to |
| `share/` | the token of the share link this tab opened: out of the address, in memory, through a sign-in |
| `components/` | the signed-in layout (a sidebar on wide screens, a top bar with a menu button on phones) with the organization switcher, the balance and the menu grouped by section, its refresh signal and the banner of a suspended organization, the frame without a session, the icons and the logo, stat tiles, the status line, the problem display, form fields, the one-time code, times, the "load more" footer |
| `pages/` | the shell's own pages, the sign-in page, the profile with its membership list, join and new-organization pages, the portfolio hook; `admin/` (invites, members), `platform/` (tenants), `wallet/` (balance, deposit, withdrawal, return pages), `markets/` (list, draft form, one market with its price panel and chart, the trade panel with its buy and sell forms, the admin actions and the share links, portfolio, market overview), `audit/` (the log's page, the chain check, filter, the export, list with each entry's details, event names), `share/` (the page a share link opens) |
| `lib/` | the tab title hook, ids and the UUID check, the formatting of amounts (micro-units with two decimals, rounded down), prices (`units.ts`), waits, moments and how far away they are (calendar days from a day on), initials, whole numbers of a form field, the local time of a date field (`local-time.ts`), the paged list, `usePolling`, `useIdempotencyKey`, the payment page jump, the focus after an action (`focus.ts`), saving a file (`download.ts`) |
| `styles.css`, `pages.css` | all styling, light and dark, from phone width up: the colours, the frame and the shared parts, then the pages (on phones a table's rows become cards); no inline styles |

Outside `src`: `nginx/` (server, headers, the start script that builds the policy), `helm/` (the chart) and
`compose.yaml` (the image on its own).

## Serving it

`npm run bundle` writes `dist/` (`npm run build` type-checks first). The `Dockerfile` has two stages: the pinned Node.js
bundles the app, and a pinned nginx (the official image, Alpine, the stable branch, tag and
digest; Dependabot proposes updates) serves it on port 8080 as user 101. `nginx/nginx.conf` lets it run without root, `nginx/default.conf.template` is the server,
`nginx/security-headers.conf` the headers every response gets.

| Request | Answer |
|---|---|
| `/assets/...` (hashed names) | `Cache-Control: public, max-age=31536000, immutable`; a missing file is asked for at the other Pods (below), and is a 404 with `no-store` when none has it |
| `/index.html` | `Cache-Control: no-store`, so a deploy shows at once and Back brings no page of an earlier session out of the browser's memory |
| `/config.json` and other files | `Cache-Control: no-cache`, so the browser revalidates with the ETag; a missing file is a 404 |
| a path without a file extension (`/wallet`, `/auth/callback`, ...) | `index.html`, for the app's own routes |
| `/v1/...` (the gateway sends the paths it does not route here) | a 404 problem with `Cache-Control: private, no-store` |
| `/healthz` | `ok`, never cached and not logged: the probes and the image's health check |
| anything but GET or HEAD | 405 |

Every response but nginx's own 400 and 405 carries `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, a
`Permissions-Policy` and the cross-origin policies; `server_tokens` is off and text is gzipped. Strict transport security
is the gateway's, since TLS ends there. The document has the Content-Security-Policy: `default-src 'self'`, no inline
script or style, `connect-src 'self'` and the origin of the issuer (and of `auditExportUrl` when `config.json` has
one), `frame-ancestors 'none'`, `form-action 'self'`.

**Two versions at once.** During an update Pods of the old and the new version serve side by side. The document names the files of
its own version (`/assets/index-<hash>.js`), and the browser's next request may reach a Pod of the other one. So a Pod that lacks a
file asks the others, whom it finds under the name `CHANCE_PEERS` (the chart's Service `web-pods`), and passes the answer on. Before
that the page stayed blank for whoever came at the wrong moment. A Pod asked this way never asks further. Without `CHANCE_PEERS`, as
in compose, a missing file is a 404 at once.

The issuer is only known when the container runs, so `nginx/18-chance-csp.envsh` reads it from `config.json` at start,
and the entrypoint then renders the template with its origin. The same goes for the optional `auditExportUrl`, whose
origin is set empty when there is none (the entrypoint would otherwise leave the variable in the header, and nginx would
not start). Only a plain http(s) origin passes (host name or IPv4 address, optional port); anything else stops the
container with a message. Another address is another `config.json` and a restart, never a new image; the image's own
`config.json` holds the development defaults.

The image on its own: `docker compose up --build` serves http://localhost:5173 (the address the realm allows) with a
read-only file system and no capabilities, and `CHANCE_WEB_CONFIG=./other.json` mounts another configuration. It serves
the static files only; the API needs the gateway in front, so use `npm run dev` for pages with data. nginx writes to
`/tmp` and to `/etc/nginx/conf.d` (the rendered server block), which compose and the chart mount as memory or empty-dir
volumes of user 101.

The Helm chart in `helm/` is installed as the release `web`: the Service takes the release's name, and the gateway
routes `/` to `web:8080`. `values.yaml` documents every key. `config` becomes the `config.json` of a ConfigMap mounted
over the image's file, and a change restarts the Pods; `networkPolicy.enabled` (on in prod) admits only the gateway, and lets the
Pods out only to each other (the files of the other version, above) and to DNS;
the chart's smoke test runs after every deploy (health endpoint, `config.json` names an issuer, `index.html` is `no-store`
and its script is there). An update begins with a canary (`canary.enabled`, turned on by the repository `deployments`, ADR-075): one Pod of the
new version gets a share of the requests for a minute, while a judge in it repeats the smoke test. Only then does the
Deployment get the version; when the canary fails, it stays as it was. The pipeline passes `image.repository`, `image.tag` and
`image.digest`. `config.issuer` is empty in
`values-prod.yaml` on purpose, and the schema lets an empty issuer render: the pipeline fills in
`https://<public host>/realms/chance` from the organization variable `PUBLIC_HOST`. A version without it
stops the container at start, so the old Pod goes on serving and the version is taken back instead of serving a sign-in that goes to
localhost. The deposit return paths are paths on the same host, so they do not depend on the public host.
`config.auditExportUrl` is left out by default; where an export function runs, set its `https` address, and the schema
refuses any other scheme, a query, a fragment or a user.
`.github/workflows/ci-cd.yml` calls the organization's shared workflow with `service: web`. On `main` it builds and
pushes the image. A push to `main` also releases the version: the pipeline writes the commit and the image digest into the repository
[`deployments`](https://github.com/RSO-ekipa10/deployments), from where Argo CD brings them into the namespace `prod`, runs
the smoke test and has a failed version taken back.

```bash
helm lint helm -f helm/values-prod.yaml --set-string image.tag=sha-test
helm template web helm -n prod -f helm/values-prod.yaml --set-string image.tag=sha-test | kubeconform -strict -summary -kubernetes-version 1.35.0 -
```

## Dependencies

All pinned to exact versions in `package.json` (`.npmrc` has `save-exact`), with `package-lock.json`; versions taken
from the npm registry on 2026-11-11. TypeScript stays on 6.0.3: typescript-eslint 8.77 supports TypeScript only below
6.1.0, so 7.0 is out of its range. `ajv`, `ajv-formats` and `yaml` (tests only) read the contract copies and check the
mocked requests and answers against them, and `graphql` (tests only) does so for market-data's GraphQL schema; `msw` is the mock API.
