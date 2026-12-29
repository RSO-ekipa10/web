import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { auditQuery, narrows, NO_FILTERS } from "../src/api/audit";
import type { AuditEntry, VerifyResult } from "../src/api/audit";
import { formatDateTime } from "../src/lib/format";
import { readFilters, typesOf } from "../src/pages/audit/AuditFilterForm";
import type { FilterValues } from "../src/pages/audit/AuditFilterForm";
import { eventTitle } from "../src/pages/audit/wording";
import { contractHandler, problem, reply, unauthorized, unavailable } from "./support/contract";
import { auditEntry, CORRELATION_ID, MARKET_ID, organization, platformAdminOidc, quietHandlers, tenantAdminOidc, TENANT_ID, traderOidc, USER_ID } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const typing = () => userEvent.setup({ delay: null });
const page = (items: AuditEntry[], nextCursor: string | null = null) => reply(200, { items, nextCursor });
const openLog = () => renderApp({ user: tenantAdminOidc(), path: "/audit" });
const setValue = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

const DEPOSIT_ID = "0d1e2f3a-4b5c-4d6e-8f70-81920a1b2c3d";
const OPENED = "si.chance.markets.MarketOpened.v1";
const RESOLVED = "si.chance.markets.MarketResolved.v1";

/** A deposit that succeeded, one entry before the market of the fixtures opened. */
const depositEntry = (overrides: Partial<AuditEntry> = {}): AuditEntry =>
  auditEntry({
    seq: 6,
    eventId: "d6b0a2c4-1e3f-4b5d-8a7c-9e0f1a2b3c4d",
    eventType: "si.chance.payments.DepositSucceeded.v1",
    source: "/chance/payments",
    subject: DEPOSIT_ID,
    occurredAt: "2026-11-10T09:30:00Z",
    recordedAt: "2026-11-10T09:30:01Z",
    payload: { depositId: DEPOSIT_ID, userId: USER_ID, amount: 1250 },
    prevHash: "3c".repeat(32),
    hash: "5e".repeat(32),
    ...overrides,
  });

/** The table's rows as their cells' text. */
async function rows() {
  const table = await screen.findByRole("table", { name: "Audit log, newest first" });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => Array.from((row as HTMLTableRowElement).cells, (cell) => cell.textContent));
}

/** The details a button opened, as their terms and values. */
function detailsOf(toggle: HTMLElement) {
  const opened = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
  if (!opened) throw new Error("The button controls nothing");
  return Object.fromEntries(Array.from(opened.querySelectorAll("dt"), (term) => [term.textContent, term.nextElementSibling?.textContent]));
}

beforeEach(() => server.use(...quietHandlers()));

describe("the audit log", () => {
  it("lists the entries newest first: what happened, when, to what and by whom", async () => {
    server.use(
      contractHandler("listMyOrganizations", () => reply(200, { items: [organization({ role: "tenant-admin" })], nextCursor: null, identityPending: false })),
      contractHandler("listAuditEntries", () =>
        page([
          auditEntry(),
          depositEntry(),
          // A type of another shape, from nobody in particular.
          auditEntry({ seq: 5, eventId: "evt-5", eventType: "billing.invoice.sent", source: "/elsewhere", subject: TENANT_ID, actor: null, occurredAt: "2026-11-09T08:00:00Z" }),
        ]),
      ),
    );
    openLog();

    expect(await rows()).toEqual([
      ["7", formatDateTime("2026-11-11T10:00:00Z"), `Market opened ${OPENED}`, MARKET_ID, USER_ID, "Details of entry 7"],
      ["6", formatDateTime("2026-11-10T09:30:00Z"), "Deposit succeeded si.chance.payments.DepositSucceeded.v1", DEPOSIT_ID, USER_ID, "Details of entry 6"],
      ["5", formatDateTime("2026-11-09T08:00:00Z"), "billing.invoice.sent", TENANT_ID, "None", "Details of entry 5"],
    ]);
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["No.", "When", "Event", "Subject", "Actor", "More"]);
    expect(screen.getByRole("rowheader", { name: `Market opened ${OPENED}` })).toBeInTheDocument();
    expect(await screen.findByText(/^Every event in Acme Traders, newest first\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load older entries" })).not.toBeInTheDocument();
  });

  it("speaks of the organization without its name while the memberships are not read", async () => {
    openLog();
    expect(await screen.findByText(/^Every event in your organization, newest first\./)).toBeInTheDocument();
  });

  it("opens an entry's details: the ids, both hashes and the event's data", async () => {
    server.use(contractHandler("listAuditEntries", () => page([auditEntry(), depositEntry({ correlationId: null, causationId: null, payload: null })])));
    openLog();
    const user = typing();
    const first = await screen.findByRole("button", { name: "Details of entry 7" });
    const second = screen.getByRole("button", { name: "Details of entry 6" });
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(first).not.toHaveAttribute("aria-controls");
    expect(screen.queryByText("Hash")).not.toBeInTheDocument();

    await user.click(first);

    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(detailsOf(first)).toEqual({
      "Correlation id": CORRELATION_ID,
      "Caused by request": auditEntry().causationId,
      "Event id": auditEntry().eventId,
      Source: "/chance/markets",
      Recorded: formatDateTime("2026-11-11T10:00:02Z"),
      Hash: "a7".repeat(32),
      "Hash of the entry before": "5e".repeat(32),
      Data: JSON.stringify(auditEntry().payload, null, 2),
    });
    // The other entry stays shut until it is asked for.
    expect(second).toHaveAttribute("aria-expanded", "false");

    await user.click(second);
    expect(detailsOf(second)).toMatchObject({ "Correlation id": "None", "Caused by request": "None", Source: "/chance/payments", Data: "null" });

    // Shutting one leaves the other open, and the focus on the button.
    await user.click(first);
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(first).not.toHaveAttribute("aria-controls");
    expect(first).toHaveFocus();
    expect(second).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByText("Hash")).toHaveLength(1);
  });

  it("loads older entries with the service's cursor and asks for nothing else", async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      contractHandler("listAuditEntries", ({ query }) => {
        queries.push(Object.fromEntries(query));
        return query.get("cursor") === "before-6" ? page([depositEntry()]) : page([auditEntry()], "before-6");
      }),
    );
    openLog();
    expect(await rows()).toHaveLength(1);

    await typing().click(screen.getByRole("button", { name: "Load older entries" }));

    await waitFor(async () => expect((await rows()).map((cells) => cells[0])).toEqual(["7", "6"]));
    expect(screen.queryByRole("button", { name: "Load older entries" })).not.toBeInTheDocument();
    expect(queries).toEqual([{}, { cursor: "before-6" }]);
  });

  it("says that nothing is recorded yet, or that nothing matches the filter", async () => {
    openLog();
    expect(await screen.findByText("Nothing is recorded yet. Entries appear as members join, markets open and credits move.")).toBeInTheDocument();

    const user = typing();
    await user.type(screen.getByLabelText("Actor"), USER_ID);
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByText("No entry matches the filter.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("the audit log's filter", () => {
  it("sends everything that is filled in together, and nothing after Clear", async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      contractHandler("listAuditEntries", ({ query }) => {
        queries.push(Object.fromEntries(query));
        return page(query.has("type") ? [auditEntry()] : [auditEntry(), depositEntry()]);
      }),
    );
    openLog();
    expect(await rows()).toHaveLength(2);
    const user = typing();

    // Commas, spaces and a repeated type.
    setValue("Event types", ` ${OPENED}, ${RESOLVED}  ${OPENED},`);
    setValue("From", "2026-11-01T08:00");
    setValue("To", "2026-11-30T18:30");
    await user.type(screen.getByLabelText("Subject"), ` ${MARKET_ID} `);
    await user.type(screen.getByLabelText("Actor"), USER_ID);
    await user.type(screen.getByLabelText("Correlation id"), CORRELATION_ID);
    // Nothing is asked while the fields are filled in.
    expect(queries).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(async () => expect(await rows()).toHaveLength(1));
    expect(queries[1]).toEqual({
      type: `${OPENED},${RESOLVED}`,
      // The fields hold local time; the end takes its whole minute.
      from: new Date(2026, 10, 1, 8, 0).toISOString(),
      to: new Date(2026, 10, 30, 18, 30, 59, 999).toISOString(),
      subject: MARKET_ID,
      actor: USER_ID,
      correlationId: CORRELATION_ID,
    });

    await user.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(async () => expect(await rows()).toHaveLength(2));
    expect(queries[2]).toEqual({});
    for (const label of ["Event types", "From", "To", "Subject", "Actor", "Correlation id"]) expect(screen.getByLabelText(label)).toHaveValue("");
  });

  it("reads the log again when the same filter is applied once more", async () => {
    let asked = 0;
    server.use(
      contractHandler("listAuditEntries", () => {
        asked += 1;
        return page(asked === 1 ? [depositEntry()] : [auditEntry(), depositEntry()]);
      }),
    );
    openLog();
    expect(await rows()).toHaveLength(1);

    await typing().click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(async () => expect(await rows()).toHaveLength(2));
    expect(asked).toBe(2);
  });

  it("checks the fields before anything is asked", async () => {
    let asked = 0;
    server.use(
      contractHandler("listAuditEntries", () => {
        asked += 1;
        return page([auditEntry()]);
      }),
    );
    openLog();
    await rows();
    const user = typing();
    const apply = screen.getByRole("button", { name: "Apply" });

    setValue("Event types", Array.from({ length: 21 }, (_, index) => `si.chance.markets.Kind${index}.v1`).join(","));
    setValue("From", "2026-11-30T18:30");
    setValue("To", "2026-11-01T08:00");
    await user.click(apply);

    expect(screen.getByLabelText("Event types")).toHaveAccessibleDescription(/Name at most 20 event types\.$/);
    expect(screen.getByLabelText("Event types")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("To")).toHaveAccessibleDescription(/Pick an end that is not before the start\.$/);
    expect(screen.getByLabelText("From")).not.toHaveAttribute("aria-invalid");
    // The list stays as it was.
    expect(await rows()).toHaveLength(1);
    expect(asked).toBe(1);

    setValue("Event types", OPENED);
    setValue("To", "2026-11-30T18:30");
    await user.click(apply);

    await waitFor(() => expect(asked).toBe(2));
    expect(screen.getByLabelText("Event types")).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText("Pick an end that is not before the start.")).not.toBeInTheDocument();
  });
});

describe("the audit log, when the service refuses", () => {
  it("names the fields of a 400", async () => {
    server.use(
      contractHandler("listAuditEntries", () =>
        reply(400, problem(400, "Validation failed", { code: "validation_failed", detail: "The query is not valid.", errors: [{ field: "actor", message: "must not be longer than 255 characters" }] })),
      ),
    );
    openLog();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the audit log");
    expect(alert).toHaveTextContent("actor: must not be longer than 255 characters");
  });

  it("shows a refusal in the service's words", async () => {
    server.use(contractHandler("listAuditEntries", () => reply(403, problem(403, "Forbidden", { code: "forbidden", detail: "The role tenant-admin is needed." }))));
    openLog();
    expect(await screen.findByRole("alert")).toHaveTextContent("The role tenant-admin is needed.");
  });

  it("says how long to wait while a new organization has no log yet, and tries again", async () => {
    let ready = false;
    server.use(contractHandler("listAuditEntries", () => (ready ? page([auditEntry()]) : unavailable("tenant_not_ready", 5))));
    openLog();

    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 5 seconds.");
    // The filter stays usable above the failure.
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();

    ready = true;
    await typing().click(screen.getByRole("button", { name: "Try again" }));

    expect(await rows()).toHaveLength(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the entries above when older ones do not come", async () => {
    server.use(contractHandler("listAuditEntries", ({ query }) => (query.has("cursor") ? unavailable("identity_provider_unavailable") : page([auditEntry()], "before-7"))));
    openLog();
    await typing().click(await screen.findByRole("button", { name: "Load older entries" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load older entries");
    expect(await rows()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Load older entries" })).toBeEnabled();
  });

  it("ends the session when the token no longer holds", async () => {
    server.use(contractHandler("listAuditEntries", () => unauthorized()));
    const oidc = openLog();

    expect(await screen.findByText(/^Your session has ended\./)).toBeInTheDocument();
    expect(oidc.removeUser).toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Audit log" })).not.toBeInTheDocument();
  });

  it.each([
    ["a trader", traderOidc],
    ["a platform admin", platformAdminOidc],
  ])("stays closed to %s, without asking the service", async (_who, session) => {
    let asked = false;
    server.use(
      contractHandler("listAuditEntries", () => {
        asked = true;
        return page([]);
      }),
    );
    renderApp({ user: session(), path: "/audit" });

    expect(await screen.findByRole("heading", { name: "Not allowed" })).toBeInTheDocument();
    expect(asked).toBe(false);
  });
});

describe("the check of the audit log's chain", () => {
  const check = () => screen.findByRole("button", { name: "Check the log" });

  /** A check whose answer waits until the test lets it go. */
  function slowCheck(result: VerifyResult) {
    const queries: string[][] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      contractHandler("verifyAuditChain", async ({ query }) => {
        queries.push(Array.from(query.keys()));
        await gate;
        return reply(200, result);
      }),
    );
    return { queries, release: () => release() };
  }

  it("asks only on request, and says that the log is intact and how many entries were read", async () => {
    const slow = slowCheck({ valid: true, entries: 1204, brokenAtSeq: null, next: null });
    openLog();
    const button = await check();
    expect(slow.queries).toEqual([]);

    await typing().click(button);

    expect(await screen.findByText("Checking every entry...")).toBeInTheDocument();
    expect(button).toBeDisabled();
    // A browser takes the focus from a button that is switched off.
    button.blur();
    slow.release();
    expect(await screen.findByText("The log is intact: 1,204 entries checked, each chained to the one before.")).toHaveAttribute("role", "status");
    expect(button).toBeEnabled();
    await waitFor(() => expect(button).toHaveFocus());
    expect(screen.queryByText("Checking every entry...")).not.toBeInTheDocument();
    expect(slow.queries).toEqual([[]]);
  });

  it("leaves the focus where the admin moved it while the check ran", async () => {
    const slow = slowCheck({ valid: true, entries: 3, brokenAtSeq: null, next: null });
    openLog();
    const user = typing();
    await user.click(await check());
    await user.click(screen.getByLabelText("Actor"));

    slow.release();

    expect(await screen.findByText(/^The log is intact/)).toBeInTheDocument();
    expect(screen.getByLabelText("Actor")).toHaveFocus();
  });

  it.each([
    [1, "The log is intact: 1 entry checked, each chained to the one before."],
    [0, "Nothing to check yet: the log has no entries."],
  ])("counts %i entries in words", async (entries, words) => {
    server.use(contractHandler("verifyAuditChain", () => reply(200, { valid: true, entries, brokenAtSeq: null, next: null })));
    openLog();
    await typing().click(await check());
    expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it("names the first entry of a broken log", async () => {
    server.use(contractHandler("verifyAuditChain", () => reply(200, { valid: false, entries: 12, brokenAtSeq: 9, next: null })));
    openLog();
    await typing().click(await check());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The log is broken");
    expect(alert).toHaveTextContent("The first entry that does not fit is number 9: it was changed after it was written, or an entry before it was changed or removed.");
    expect(alert).toHaveTextContent("12 entries read.");
    expect(screen.queryByText(/^The log is intact/)).not.toBeInTheDocument();
  });

  it("says that the log is broken even when the service names no entry", async () => {
    server.use(contractHandler("verifyAuditChain", () => reply(200, { valid: false, entries: 1, brokenAtSeq: null, next: null })));
    openLog();
    await typing().click(await check());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("An entry was changed or removed after it was written.");
    expect(alert).toHaveTextContent("1 entry read.");
  });

  it("gives the wait when audit runs as many checks as it allows, and checks on the next press", async () => {
    let busy = true;
    server.use(contractHandler("verifyAuditChain", () => (busy ? unavailable("verify_busy", 20) : reply(200, { valid: true, entries: 3, brokenAtSeq: null, next: null }))));
    openLog();
    const user = typing();
    await user.click(await check());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The log could not be checked");
    expect(alert).toHaveTextContent("Try again in about 20 seconds.");
    expect(screen.getByText("Audit runs one check of an organization at a time and only a few in all, and yours did not start.")).toBeInTheDocument();

    busy = false;
    await user.click(await check());

    expect(await screen.findByText(/^The log is intact: 3 entries checked/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/yours did not start/)).not.toBeInTheDocument();
  });

  describe("of a long log", () => {
    const hashAt = (seq: number) => String(seq / 100_000).repeat(64);
    /** A log of three pieces: 100,000 entries, as many again and 5 more. The pieces after the first wait for `held`. */
    function longLog(broken: Partial<VerifyResult> = {}) {
      const log = { asked: [] as string[], held: null as Promise<void> | null, answer: null as (() => Response) | null };
      server.use(
        contractHandler("verifyAuditChain", async ({ query }) => {
          const after = Number(query.get("after") ?? 0);
          log.asked.push(`${after} ${query.get("hash") ?? "-"}`);
          if (after > 0) await log.held;
          if (log.answer) return log.answer();
          const last = after === 200_000;
          const end = after + 100_000;
          return reply(200, { valid: true, entries: last ? 5 : 100_000, brokenAtSeq: null, next: last ? null : { after: end, hash: hashAt(end) }, ...(after === 100_000 ? broken : {}) });
        }),
      );
      return log;
    }
    /** Starts the check, and holds the second piece until release(). */
    async function upToTheSecondPiece(log: ReturnType<typeof longLog>) {
      let release: () => void = () => undefined;
      log.held = new Promise((resolve) => (release = resolve));
      openLog();
      await typing().click(await check());
      expect(await screen.findByText("Checking every entry... The first 100,000 entries are in order.")).toBeInTheDocument();
      return () => release();
    }

    it("goes on piece by piece, says how far it is and adds the pieces up", async () => {
      const log = longLog();
      const release = await upToTheSecondPiece(log);
      release();
      expect(await screen.findByText("The log is intact: 200,005 entries checked, each chained to the one before.")).toBeInTheDocument();
      expect(log.asked).toEqual(["0 -", `100000 ${hashAt(100_000)}`, `200000 ${hashAt(200_000)}`]);
    });

    it("ends at the first piece that is broken", async () => {
      const log = longLog({ valid: false, brokenAtSeq: 150_000 });
      openLog();
      await typing().click(await check());
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("The first entry that does not fit is number 150000");
      expect(alert).toHaveTextContent("200,000 entries read.");
      expect(log.asked).toHaveLength(2);
    });

    it("can be stopped, and goes on from there", async () => {
      const log = longLog();
      const release = await upToTheSecondPiece(log);
      await typing().click(screen.getByRole("button", { name: "Stop" }));
      expect(await screen.findByText("The check was stopped. The first 100,000 entries are in order; the rest was not read.")).toBeInTheDocument();
      expect(await check()).toHaveFocus();
      release();
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(log.asked).toHaveLength(2);

      await typing().click(screen.getByRole("button", { name: "Go on" }));
      expect(await screen.findByText(/^The log is intact: 200,005 entries checked/)).toBeInTheDocument();
      expect(log.asked.slice(2)).toEqual([`100000 ${hashAt(100_000)}`, `200000 ${hashAt(200_000)}`]);
    });

    it("keeps what it has when a later piece fails", async () => {
      const log = longLog();
      const release = await upToTheSecondPiece(log);
      log.answer = () => unavailable("verify_busy", 20);
      release();
      expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 20 seconds.");
      expect(screen.getByText("The first 100,000 entries are in order; the rest was not read.")).toBeInTheDocument();
      expect(screen.queryByText(/yours did not start/)).not.toBeInTheDocument();
      log.answer = null;
      await typing().click(screen.getByRole("button", { name: "Go on" }));
      expect(await screen.findByText(/^The log is intact: 200,005 entries checked/)).toBeInTheDocument();
    });

    it("ends when the admin leaves the page", async () => {
      const log = longLog();
      const release = await upToTheSecondPiece(log);
      await typing().click(screen.getByRole("link", { name: "Profile" }));
      await screen.findByRole("heading", { level: 1, name: "Profile" });
      release();
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(log.asked).toHaveLength(2);
    });
  });

  it("shows any other refusal in the service's words, and drops the last result for a new check", async () => {
    let allowed = true;
    server.use(
      contractHandler("verifyAuditChain", () =>
        allowed ? reply(200, { valid: true, entries: 3, brokenAtSeq: null, next: null }) : reply(403, problem(403, "Forbidden", { code: "forbidden", detail: "The role tenant-admin is needed." })),
      ),
    );
    openLog();
    const user = typing();
    await user.click(await check());
    expect(await screen.findByText(/^The log is intact/)).toBeInTheDocument();

    allowed = false;
    await user.click(await check());

    expect(await screen.findByRole("alert")).toHaveTextContent("The role tenant-admin is needed.");
    expect(screen.queryByText(/^The log is intact/)).not.toBeInTheDocument();
    expect(screen.queryByText(/yours did not start/)).not.toBeInTheDocument();
  });
});

describe("the audit log's words and filters", () => {
  it.each([
    [OPENED, "Market opened"],
    ["si.chance.payments.DepositSucceeded.v1", "Deposit succeeded"],
    ["si.chance.tenants.TenantCreated.v12", "Tenant created"],
    ["si.chance.market-data.PriceTick.v1", "Price tick"],
    // Not our shape: shown as it came.
    ["billing.invoice.sent", "billing.invoice.sent"],
    ["si.chance.markets.marketOpened.v1", "si.chance.markets.marketOpened.v1"],
    ["si.chance.markets.MarketOpened", "si.chance.markets.MarketOpened"],
    ["", ""],
  ])("reads the type %j as %j", (type, title) => {
    expect(eventTitle(type)).toBe(title);
  });

  it("splits the types at commas and spaces and keeps each once", () => {
    expect(typesOf(" a.b , c.d\n a.b,,e.f ")).toEqual(["a.b", "c.d", "e.f"]);
    expect(typesOf("  ,")).toEqual([]);
  });

  const values = (overrides: Partial<FilterValues> = {}): FilterValues => ({ types: "", from: "", to: "", correlationId: "", actor: "", subject: "", ...overrides });

  it("reads empty fields as no filter", () => {
    expect(readFilters(values({ subject: "   " }))).toEqual({ filters: NO_FILTERS, errors: {} });
    expect(narrows(NO_FILTERS)).toBe(false);
    expect(auditQuery(NO_FILTERS)).toEqual({ type: "", from: null, to: null, correlationId: null, actor: null, subject: null });
  });

  it("knows a filter from none", () => {
    expect(narrows({ ...NO_FILTERS, types: [OPENED] })).toBe(true);
    expect(narrows({ ...NO_FILTERS, to: "2026-11-30T17:30:59.999Z" })).toBe(true);
    expect(narrows({ ...NO_FILTERS, actor: USER_ID })).toBe(true);
  });

  it("takes a start and an end in the same minute", () => {
    const { filters, errors } = readFilters(values({ from: "2026-11-30T18:30", to: "2026-11-30T18:30" }));
    expect(errors).toEqual({});
    expect(filters).toMatchObject({ from: new Date(2026, 10, 30, 18, 30).toISOString(), to: new Date(2026, 10, 30, 18, 30, 59, 999).toISOString() });
  });

  it("refuses a date that is none, and a type longer than the service takes", () => {
    // A browser without the date field hands over what was typed.
    expect(readFilters(values({ from: "yesterday", to: "30.11.2026" }))).toEqual({
      filters: null,
      errors: { from: "Pick a date and a time, or leave the field empty.", to: "Pick a date and a time, or leave the field empty." },
    });
    expect(readFilters(values({ types: `${OPENED},${"x".repeat(256)}` })).errors).toEqual({ types: "An event type has at most 255 characters." });
    expect(readFilters(values({ types: "x".repeat(255) })).filters?.types).toEqual(["x".repeat(255)]);
  });
});
