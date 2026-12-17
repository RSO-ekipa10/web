import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import type { CreateMarketRequest } from "../src/api/markets";
import { closeTimeFrom, localFieldValue } from "../src/pages/markets/CreateMarketForm";
import { contractHandler, problem, reply, unavailable } from "./support/contract";
import { market, MARKET_ID, organization, otherOrganization, quietHandlers, tenantAdminOidc, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });

beforeEach(() => server.use(...quietHandlers()));

const SECOND_ID = "01a26b00-0000-7000-8000-00000000a002";
const DRAFT_ID = "01a26b00-0000-7000-8000-00000000a003";

/** The table's rows as their cells' text. */
async function rows() {
  const table = await screen.findByRole("table", { name: "Markets of the organization" });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => Array.from((row as HTMLTableRowElement).cells, (cell) => cell.textContent));
}

describe("the market list", () => {
  it("shows a trader the markets with their status and close time, each linked to its page", async () => {
    server.use(
      contractHandler("listMarkets", () =>
        reply(200, { items: [market(), market({ id: SECOND_ID, question: "Will it snow in Ljubljana on 24 December?", status: "resolved", outcome: "NO" })], nextCursor: null }),
      ),
    );
    renderApp({ user: traderOidc(), path: "/markets" });

    expect(await rows()).toEqual([
      [market().question, "Open", expect.any(String)],
      ["Will it snow in Ljubljana on 24 December?", "Resolved: NO", expect.any(String)],
    ]);
    expect(screen.getByRole("link", { name: market().question })).toHaveAttribute("href", `/markets/${MARKET_ID}`);
    expect(screen.queryByRole("button", { name: "Make a market" })).not.toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Markets of the organization" });
    expect(within(table).getByText("Open")).toHaveClass("pill", "pill-open");
    expect(within(table).getByText("Resolved: NO")).toHaveClass("pill", "pill-resolved", "pill-no");
    // Only an open market says how far away its close is.
    expect(within(table).getAllByText(/^in /)).toHaveLength(1);
  });

  it("shows an open market past its close time as trading ended, with no countdown", async () => {
    server.use(
      contractHandler("listMarkets", () =>
        reply(200, { items: [market({ closeTime: "2020-01-01T12:00:00Z" }), market({ id: SECOND_ID, question: "Will it snow in Ljubljana on 24 December?" })], nextCursor: null }),
      ),
    );
    renderApp({ user: traderOidc(), path: "/markets" });

    const table = await screen.findByRole("table", { name: "Markets of the organization" });
    const [, past, open] = within(table).getAllByRole("row");
    expect(within(past!).getByText("Trading ended")).toHaveClass("pill", "pill-ended");
    expect(within(past!).queryByText(/ago$/)).not.toBeInTheDocument();
    expect(within(open!).getByText("Open")).toHaveClass("pill", "pill-open");
    expect(within(open!).getByText(/^in /)).toBeInTheDocument();
  });

  it("shows a tenant admin the drafts and the funding, and reads further pages on request", async () => {
    const cursors: (string | null)[] = [];
    server.use(
      contractHandler("listMarkets", ({ query }) => {
        cursors.push(query.get("cursor"));
        return query.get("cursor") === null
          ? reply(200, { items: [market({ id: DRAFT_ID, status: "draft", version: 1, openedAt: null })], nextCursor: "next-1" })
          : reply(200, { items: [market({ fundingAmount: 2500 })], nextCursor: null });
      }),
    );
    renderApp({ user: tenantAdminOidc(), path: "/markets" });

    expect(await rows()).toEqual([[market().question, "Draft", expect.any(String), "1,000 credits"]]);
    await typing().click(screen.getByRole("button", { name: "Load more markets" }));
    expect(await screen.findByText("2,500 credits")).toBeInTheDocument();
    expect(cursors).toEqual([null, "next-1"]);
  });

  it("names the organization of the session, the one a new market goes into", async () => {
    server.use(
      contractHandler("listMyOrganizations", () =>
        reply(200, { items: [organization({ role: "tenant-admin" }), otherOrganization()], nextCursor: null, identityPending: false }),
      ),
    );
    renderApp({ user: tenantAdminOidc(), path: "/markets" });

    expect(await screen.findByText("Markets of Acme Traders")).toBeInTheDocument();
    expect(screen.queryByText("Markets of Globex")).not.toBeInTheDocument();
  });

  it.each([
    ["a trader", traderOidc, "No market is open in your organization yet."],
    ["a tenant admin", tenantAdminOidc, "No markets yet. Make the first one, then open it so the members can trade."],
  ])("tells %s when there is none", async (_who, session, text) => {
    renderApp({ user: session(), path: "/markets" });
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("says so when the list cannot be read, and reads it again on request", async () => {
    let reads = 0;
    server.use(contractHandler("listMarkets", () => (++reads === 1 ? unavailable("database_unavailable") : reply(200, { items: [market()], nextCursor: null }))));
    renderApp({ user: traderOidc(), path: "/markets" });

    expect(await screen.findByText("Could not load the markets")).toBeInTheDocument();
    await typing().click(screen.getByRole("button", { name: "Try again" }));
    expect(await rows()).toHaveLength(1);
  });
});

describe("making a market", () => {
  async function openForm() {
    renderApp({ user: tenantAdminOidc(), path: "/markets" });
    await typing().click(await screen.findByRole("button", { name: "Make a market" }));
    return screen.getByRole("form", { name: "New market" });
  }

  const field = (label: string) => screen.getByLabelText(label);
  const setValue = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });

  it("checks every field before it sends anything", async () => {
    let sent = 0;
    server.use(contractHandler("createMarket", () => (sent++, reply(201, market()))));
    await openForm();
    setValue("Question", "Rain?");
    setValue("Trading closes", localFieldValue(new Date(Date.now() + 60_000)));
    setValue("Starting price of YES", "1.20");
    setValue("Funding in credits", "50");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));

    expect(screen.getByText("Ask in 10 to 200 characters.")).toBeInTheDocument();
    expect(screen.getByText("Pick a time at least 5 minutes from now.")).toBeInTheDocument();
    expect(screen.getByText("Enter a price from 0.01 to 0.99, with at most two decimals.")).toBeInTheDocument();
    expect(screen.getByText("Enter whole credits from 100 to 100,000.")).toBeInTheDocument();
    expect(field("Question")).toHaveAttribute("aria-invalid", "true");
    expect(sent).toBe(0);
  });

  it("refuses a close time more than 366 days ahead and a field without a date", async () => {
    await openForm();
    setValue("Question", "Will the ECB cut its interest rates by 31 March 2027?");
    setValue("Trading closes", localFieldValue(new Date(Date.now() + 400 * 24 * 3_600_000)));
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));
    expect(screen.getByText("Pick a time within 366 days.")).toBeInTheDocument();

    setValue("Trading closes", "");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));
    expect(screen.getByText("Pick a date and a time.")).toBeInTheDocument();
  });

  it("sends the draft and opens the new market's page", async () => {
    const bodies: CreateMarketRequest[] = [];
    server.use(
      contractHandler("createMarket", ({ body }) => {
        bodies.push(body as CreateMarketRequest);
        return reply(201, market({ status: "draft", version: 1, openedAt: null }), { headers: { Location: `/v1/markets/${MARKET_ID}` } });
      }),
      contractHandler("getMarket", () => reply(200, market({ status: "draft", version: 1, openedAt: null }))),
    );
    await openForm();
    const closes = localFieldValue(new Date(Date.now() + 30 * 24 * 3_600_000));
    setValue("Question", "  Will the ECB cut its interest rates by 31 March 2027?  ");
    setValue("Description (optional)", "Decided by the ECB's press release.");
    setValue("Trading closes", closes);
    setValue("Starting price of YES", ".35");
    expect(screen.getByText("NO starts at 0.65.")).toBeInTheDocument();
    setValue("Funding in credits", "1500");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));

    expect(await screen.findByRole("heading", { level: 1, name: market().question })).toBeInTheDocument();
    expect(screen.getByText("The market is a draft. Open it to fund it from your balance and let the members trade.")).toBeInTheDocument();
    expect(bodies).toEqual([
      {
        question: "Will the ECB cut its interest rates by 31 March 2027?",
        description: "Decided by the ECB's press release.",
        closeTime: closeTimeFrom(closes),
        startingPrice: 0.35,
        fundingAmount: 1500,
      },
    ]);
  });

  it("shows the service's field errors under their fields", async () => {
    server.use(
      contractHandler("createMarket", () =>
        reply(400, problem(400, "Bad Request", { code: "validation_failed", detail: "The request is invalid", errors: [{ field: "body.closeTime", message: "is too soon" }] })),
      ),
    );
    await openForm();
    setValue("Question", "Will the ECB cut its interest rates by 31 March 2027?");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));

    expect(await screen.findByText("is too soon")).toBeInTheDocument();
    expect(field("Trading closes")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("The market was not made")).toBeInTheDocument();
  });

  it("explains a refusal for a suspended organization", async () => {
    server.use(contractHandler("createMarket", () => reply(403, problem(403, "Forbidden", { code: "tenant_suspended", detail: "The organization is suspended" }))));
    await openForm();
    setValue("Question", "Will the ECB cut its interest rates by 31 March 2027?");
    await typing().click(screen.getByRole("button", { name: "Make the draft" }));
    expect(await screen.findByText(/Your organization is suspended/)).toBeInTheDocument();
  });

  it("closes on Cancel without sending anything, and gives the focus back to the button that opened it", async () => {
    let sent = 0;
    server.use(contractHandler("createMarket", () => (sent++, reply(201, market()))));
    await openForm();
    setValue("Question", "Will the ECB cut its interest rates by 31 March 2027?");
    await typing().click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("form", { name: "New market" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make a market" })).toHaveFocus();
    expect(sent).toBe(0);
  });

  it("puts the focus in its first field, and closes on Escape as well", async () => {
    await openForm();
    expect(field("Question")).toHaveFocus();
    await typing().keyboard("{Escape}");

    expect(screen.queryByRole("form", { name: "New market" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make a market" })).toHaveFocus();
  });

  it("makes no market while the organization is suspended, and says why", async () => {
    server.use(
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ role: "tenant-admin", status: "suspended" })], nextCursor: null, identityPending: false })),
    );
    renderApp({ user: tenantAdminOidc(), path: "/markets" });

    expect(await screen.findByText("No new markets while the organization is suspended.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make a market" })).toBeDisabled();
  });
});

describe("the form's time and price helpers", () => {
  it("reads only a whole datetime-local value", () => {
    expect(closeTimeFrom("2027-01-15T12:00")).toBe(new Date("2027-01-15T12:00").toISOString());
    expect(closeTimeFrom("2027-01-15")).toBeNull();
    expect(closeTimeFrom("2027-13-45T99:99")).toBeNull();
  });
});
