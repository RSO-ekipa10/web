import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_FILTERS } from "../src/api/audit";
import { exportAuditLog, fallbackFileName, fileNameOf } from "../src/api/auditExport";
import { createApiClient } from "../src/api/client";
import type { AppConfig } from "../src/config/types";
import { saveFile } from "../src/lib/download";
import { problem, reply, unauthorized } from "./support/contract";
import { CORRELATION_ID, MARKET_ID, quietHandlers, tenantAdminOidc, TENANT_ID, USER_ID } from "./support/fixtures";
import { renderApp, TEST_CONFIG } from "./support/render";
import { server } from "./support/server";

const EXPORT_URL = "https://export.test/api/audit-export";
const CONFIG: AppConfig = { ...TEST_CONFIG, auditExportUrl: EXPORT_URL };
// As the function writes it: a byte order mark, CRLF line ends.
const CSV = "\uFEFFseq,eventId,eventType\r\n7,e-7,si.chance.markets.MarketOpened.v1\r\n6,e-6,si.chance.payments.DepositSucceeded.v1\r\n";
const NAME = `audit-${TENANT_ID}-2026-12-17.csv`;
const OPENED = "si.chance.markets.MarketOpened.v1";
const RESOLVED = "si.chance.markets.MarketResolved.v1";

const typing = () => userEvent.setup({ delay: null });
const today = () => new Date().toISOString().slice(0, 10);
const bytesOf = async (file: Blob | undefined) => Array.from(new Uint8Array(await (file ?? new Blob()).arrayBuffer()));

/** The function's file answer with the headers it exposes; null drops one, as a browser hides what is not exposed. */
function fileAnswer(body = CSV, headers: Record<string, string | null> = {}) {
  const all: Record<string, string | null> = {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${NAME}"`,
    "X-Export-Rows": "2",
    "X-Export-Truncated": "false",
    "X-Correlation-Id": "export-1",
    ...headers,
  };
  const kept = Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== null);
  return new HttpResponse(body, { status: 200, headers: Object.fromEntries(kept) });
}

interface Sent {
  url: URL;
  headers: Headers;
}

/** The function at EXPORT_URL: what every request held, and the answer the test gives to the n-th one. */
function exportFunction(answer: (call: number) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  server.use(
    http.get(EXPORT_URL, ({ request }) => {
      sent.push({ url: new URL(request.url), headers: request.headers });
      return answer(sent.length);
    }),
  );
  return sent;
}

/** An answer that waits until the test lets it go. */
function held(response: () => Response) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    answer: async () => {
      await gate;
      return response();
    },
    release: () => release(),
  };
}

// jsdom has no object addresses and would try to follow a download link: the test keeps what would have been saved.
const objects = new Map<string, Blob>();
let saved: { name: string; file: Blob | undefined }[] = [];
let released: string[] = [];

beforeAll(() => {
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (file: Blob) => {
      const address = `blob:test/${objects.size + 1}`;
      objects.set(address, file);
      return address;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: (address: string) => void released.push(address) });
});

beforeEach(() => {
  objects.clear();
  saved = [];
  released = [];
  server.use(...quietHandlers());
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, file: objects.get(this.href) });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function openLog(config: AppConfig = CONFIG) {
  const session = tenantAdminOidc();
  renderApp({ user: session, path: "/audit", config });
  return session;
}

const exportButton = () => screen.findByRole("button", { name: "Export" });

describe("the audit log's export", () => {
  it("is not offered while config.json names no export function", async () => {
    openLog(TEST_CONFIG);
    expect(await screen.findByText(/^Nothing is recorded yet\./)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Export" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export" })).not.toBeInTheDocument();
  });

  it("asks the function for the whole log with the user's own token, and saves the file under its name", async () => {
    const sent = exportFunction(() => fileAnswer());
    const session = openLog();
    expect(await screen.findByRole("region", { name: "Export" })).toHaveTextContent("The whole log, newest first, in one file, not only the entries loaded below.");

    await typing().click(await exportButton());

    expect(await screen.findByText(/^Saved 2 entries as/)).toHaveTextContent(`Saved 2 entries as ${NAME}.`);
    expect(sent).toHaveLength(1);
    const request = sent[0] as Sent;
    expect(`${request.url.origin}${request.url.pathname}`).toBe(EXPORT_URL);
    // The function refuses every other parameter, limit and cursor too.
    expect([...request.url.searchParams]).toEqual([["format", "csv"]]);
    expect(request.headers.get("Authorization")).toBe(`Bearer ${session.access_token}`);
    expect(request.headers.get("Accept")).toBe("text/csv, application/problem+json");
    // The function takes the id only in this shape, and makes its own otherwise.
    expect(request.headers.get("X-Correlation-Id")).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
    expect(saved.map((file) => file.name)).toEqual([NAME]);
    expect(await bytesOf(saved[0]?.file)).toEqual(Array.from(new TextEncoder().encode(CSV)));
  });

  it("exports the applied filter in the chosen format, never what is only typed", async () => {
    const lines = `{"seq":7,"eventType":"${OPENED}"}\n`;
    const sent = exportFunction(() =>
      fileAnswer(lines, { "Content-Type": "application/x-ndjson", "Content-Disposition": `attachment; filename="audit-${TENANT_ID}-2026-12-17.jsonl"`, "X-Export-Rows": "1" }),
    );
    openLog();
    const user = typing();
    await user.type(await screen.findByLabelText("Actor"), USER_ID);
    await user.selectOptions(screen.getByLabelText("File format"), "jsonl");
    await user.click(await exportButton());

    expect(await screen.findByText(/^Saved 1 entry as/)).toBeInTheDocument();
    expect([...(sent[0] as Sent).url.searchParams]).toEqual([["format", "jsonl"]]);
    expect((sent[0] as Sent).headers.get("Accept")).toBe("application/x-ndjson, application/problem+json");

    fireEvent.change(screen.getByLabelText("Event types"), { target: { value: `${OPENED}, ${RESOLVED}` } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-01T08:00" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-30T18:30" } });
    await user.type(screen.getByLabelText("Subject"), MARKET_ID);
    await user.type(screen.getByLabelText("Correlation id"), CORRELATION_ID);
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByRole("region", { name: "Export" })).toHaveTextContent("Every entry that matches the applied filter, newest first");
    await user.click(screen.getByRole("button", { name: "Export" }));

    await waitFor(() => expect(saved).toHaveLength(2));
    expect(Object.fromEntries((sent[1] as Sent).url.searchParams)).toEqual({
      format: "jsonl",
      type: `${OPENED},${RESOLVED}`,
      from: new Date(2026, 10, 1, 8, 0).toISOString(),
      to: new Date(2026, 10, 30, 18, 30, 59, 999).toISOString(),
      subject: MARKET_ID,
      actor: USER_ID,
      correlationId: CORRELATION_ID,
    });
    expect(saved[1]?.name).toBe(`audit-${TENANT_ID}-2026-12-17.jsonl`);
    expect(await bytesOf(saved[1]?.file)).toEqual(Array.from(new TextEncoder().encode(lines)));
  });

  it("says that a cut file is not the whole log, and still saves it", async () => {
    const cut = `audit-${TENANT_ID}-2026-12-17-truncated.csv`;
    exportFunction(() => fileAnswer(CSV, { "X-Export-Truncated": "true", "X-Export-Rows": "50000", "Content-Disposition": `attachment; filename="${cut}"` }));
    openLog();
    await typing().click(await exportButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(`The file is not the whole log. ${cut} stops at 50,000 entries, the most one export takes, and holds the newest entries only.`);
    expect(alert).toHaveTextContent("Narrow the filter to a shorter time or fewer event types, and export again.");
    expect(screen.queryByText(/^Saved/)).not.toBeInTheDocument();
    expect(saved.map((file) => file.name)).toEqual([cut]);
  });

  it("never calls a file whole when the browser may not read the function's headers", async () => {
    // What a CORS layer that drops the function's Access-Control-Expose-Headers leaves to the page.
    exportFunction(() => fileAnswer(CSV, { "Content-Disposition": null, "X-Export-Rows": null, "X-Export-Truncated": null }));
    openLog();
    await typing().click(await exportButton());

    const name = `audit-${TENANT_ID}-${today()}-unverified.csv`;
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(`Saved, but perhaps not the whole log. The browser was not allowed to read whether the export stopped at its limit, so ${name} may hold the newest entries only.`);
    expect(alert).toHaveTextContent("expose its X-Export-Truncated header");
    expect(screen.queryByText(/^Saved \d/)).not.toBeInTheDocument();
    expect(saved.map((file) => file.name)).toEqual([name]);
  });

  it("calls a whole file whole without a count when the count cannot be read", async () => {
    exportFunction(() => fileAnswer(CSV, { "X-Export-Rows": null }));
    openLog();
    await typing().click(await exportButton());

    expect(await screen.findByText(/^Saved the log as/)).toHaveTextContent(`Saved the log as ${NAME}.`);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["complete", { "X-Export-Truncated": "false" }, "", "Saved 2 entries as"],
    ["cut", { "X-Export-Truncated": "true", "X-Export-Rows": null }, "-truncated", "stops at the most one export takes"],
  ])("names a %s file itself when only its name cannot be read", async (_what, headers, mark, words) => {
    exportFunction(() => fileAnswer(CSV, { "Content-Disposition": null, ...headers }));
    openLog();
    await typing().click(await exportButton());

    const name = `audit-${TENANT_ID}-${today()}${mark}.csv`;
    await waitFor(() => expect(saved.map((file) => file.name)).toEqual([name]));
    expect(screen.getByText(new RegExp(words))).toHaveTextContent(name);
  });
});

describe("the audit log's export, when the function refuses", () => {
  it.each([
    ["a refusal", 403, problem(403, "Forbidden", { code: "forbidden", detail: "The role tenant-admin is needed." }), "The role tenant-admin is needed."],
    [
      "a filter it does not take",
      400,
      problem(400, "Bad Request", { code: "validation_failed", detail: "The query is not valid.", errors: [{ field: "actor", message: "must not be longer than 255 characters" }] }),
      "actor: must not be longer than 255 characters",
    ],
    ["an audit service it cannot reach", 502, problem(502, "Bad Gateway", { code: "upstream_unreachable", detail: "The audit service could not be reached." }), "The audit service could not be reached."],
  ])("shows %s in its words with the reference to quote, and saves nothing", async (_what, status, body, words) => {
    exportFunction(() => reply(status, body, { headers: { "X-Correlation-Id": "export-9" } }));
    openLog();
    await typing().click(await exportButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The log could not be exported");
    expect(alert).toHaveTextContent(words);
    expect(alert).toHaveTextContent("Reference: export-9");
    expect(saved).toEqual([]);
    expect(screen.queryByText(/Narrow the filter/)).not.toBeInTheDocument();
  });

  it("says to narrow the filter when the export runs out of time", async () => {
    exportFunction(() => reply(504, problem(504, "Gateway Timeout", { code: "export_deadline_exceeded", detail: "The export did not finish in time." })));
    openLog();
    await typing().click(await exportButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("The export did not finish in time.");
    expect(screen.getByText("Narrow the filter to a shorter time or fewer event types, and export again.")).toHaveClass("hint");
  });

  it("gives the wait of a busy audit service, and exports on the next press", async () => {
    exportFunction((call) => (call === 1 ? reply(503, problem(503, "Service Unavailable", { code: "upstream_busy", detail: "The audit service is busy." }), { headers: { "Retry-After": "30" } }) : fileAnswer()));
    openLog();
    const user = typing();
    await user.click(await exportButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in about 30 seconds.");

    await user.click(await exportButton());

    expect(await screen.findByText(/^Saved 2 entries as/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(saved).toHaveLength(1);
  });

  it("says when the function cannot be reached", async () => {
    exportFunction(() => HttpResponse.error());
    openLog();
    await typing().click(await exportButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The server cannot be reached");
    expect(alert).toHaveTextContent(/Reference: [A-Za-z0-9-]+/);
  });

  it("ends the session when the function does not take the token", async () => {
    exportFunction(() => unauthorized());
    const oidc = tenantAdminOidc();
    const fake = renderApp({ user: oidc, path: "/audit", config: CONFIG });
    await typing().click(await exportButton());

    expect(await screen.findByText(/^Your session has ended\./)).toBeInTheDocument();
    expect(fake.removeUser).toHaveBeenCalled();
    expect(saved).toEqual([]);
  });
});

describe("the audit log's export from the keyboard", () => {
  it("names its controls and runs from the keyboard alone", async () => {
    const sent = exportFunction(() => fileAnswer());
    openLog();
    const user = typing();
    const format = await screen.findByRole("combobox", { name: "File format" });
    const button = screen.getByRole("button", { name: "Export" });
    expect(screen.getByRole("region", { name: "Export" })).toContainElement(format);

    format.focus();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(await screen.findByText(/^Saved 2 entries as/)).toHaveAttribute("role", "status");
    expect(sent).toHaveLength(1);
    expect(button).toHaveFocus();
  });

  it("keeps its controls off while the file is prepared, and gives the focus back to Export", async () => {
    const slow = held(() => fileAnswer());
    const sent = exportFunction(slow.answer);
    openLog();
    const user = typing();
    const button = await exportButton();
    await user.click(button);

    expect(await screen.findByText("Preparing the file...")).toBeInTheDocument();
    expect(button).toBeDisabled();
    expect(screen.getByLabelText("File format")).toBeDisabled();
    expect(screen.getByRole("region", { name: "Export" })).toHaveAttribute("aria-busy", "true");
    // A browser takes the focus from a button that is switched off.
    button.blur();
    slow.release();

    expect(await screen.findByText(/^Saved 2 entries as/)).toBeInTheDocument();
    await waitFor(() => expect(button).toHaveFocus());
    expect(button).toBeEnabled();
    expect(screen.getByRole("region", { name: "Export" })).toHaveAttribute("aria-busy", "false");
    expect(sent).toHaveLength(1);
  });

  it("leaves the focus where the admin moved it while the file was prepared", async () => {
    const slow = held(() => fileAnswer());
    exportFunction(slow.answer);
    openLog();
    const user = typing();
    await user.click(await exportButton());
    await user.click(screen.getByLabelText("Actor"));
    slow.release();

    expect(await screen.findByText(/^Saved 2 entries as/)).toBeInTheDocument();
    expect(screen.getByLabelText("Actor")).toHaveFocus();
  });

  it("drops an export still on its way when the page is left, and saves nothing", async () => {
    const slow = held(() => fileAnswer());
    const sent = exportFunction(slow.answer);
    openLog();
    await typing().click(await exportButton());
    await waitFor(() => expect(sent).toHaveLength(1));

    cleanup();
    slow.release();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(saved).toEqual([]);
  });
});

describe("the export's file", () => {
  it("takes the plain name the function gives for the format", () => {
    expect(fileNameOf(`attachment; filename="${NAME}"`, "csv")).toBe(NAME);
    expect(fileNameOf('attachment; FILENAME="audit-acme-2026-12-17-truncated.jsonl"', "jsonl")).toBe("audit-acme-2026-12-17-truncated.jsonl");
  });

  it.each([
    ["no header", null],
    ["no name", "attachment"],
    ["a name without quotes", "attachment; filename=audit.csv"],
    ["another extension", 'attachment; filename="audit.exe"'],
    ["the other format", 'attachment; filename="audit.jsonl"'],
    ["a path", 'attachment; filename="../audit.csv"'],
    ["a hidden file", 'attachment; filename=".audit.csv"'],
    ["a space", 'attachment; filename="audit log.csv"'],
    ["an empty name", 'attachment; filename=""'],
    ["a name too long", `attachment; filename="${"a".repeat(201)}.csv"`],
  ])("gives no name for %s", (_what, disposition) => {
    expect(fileNameOf(disposition, "csv")).toBeNull();
  });

  it("names a file itself in the function's pattern, by the UTC day", () => {
    const lateEvening = new Date("2026-12-17T23:30:00Z");
    expect(fallbackFileName(TENANT_ID, "csv", false, lateEvening)).toBe(`audit-${TENANT_ID}-2026-12-17.csv`);
    expect(fallbackFileName(TENANT_ID, "jsonl", true, lateEvening)).toBe(`audit-${TENANT_ID}-2026-12-17-truncated.jsonl`);
    expect(fallbackFileName(TENANT_ID, "csv", null, lateEvening)).toBe(`audit-${TENANT_ID}-2026-12-17-unverified.csv`);
    expect(fallbackFileName(null, "csv", false, lateEvening)).toBe("audit-tenant-2026-12-17.csv");
    expect(fallbackFileName("acme/../ x", "csv", false, lateEvening)).toBe("audit-acme..x-2026-12-17.csv");
  });

  it.each([
    [{ "X-Export-Rows": "2", "X-Export-Truncated": "false" }, 2, false],
    [{ "X-Export-Rows": " 50000 ", "X-Export-Truncated": "TRUE" }, 50000, true],
    [{ "X-Export-Rows": "-1", "X-Export-Truncated": "maybe" }, null, null],
    [{ "X-Export-Rows": "", "X-Export-Truncated": "" }, null, null],
    [{}, null, null],
  ])("reads the headers %j as rows %j and cut %j", async (headers, rows, truncated) => {
    const limit = vi.spyOn(AbortSignal, "timeout");
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(CSV, { status: 200, headers: { "Content-Type": "text/csv", ...headers } })));
    const api = createApiClient({ baseUrl: "http://gateway.test", getAccessToken: () => Promise.resolve("token-1"), fetchImpl });

    const result = await exportAuditLog(api, EXPORT_URL, "csv", NO_FILTERS);

    expect(result).toMatchObject({ rows, truncated, fileName: null });
    expect(fetchImpl).toHaveBeenCalledWith(`${EXPORT_URL}?format=csv`, expect.objectContaining({ method: "GET" }));
    // The function needs up to 220 s for a long log and the platform cuts the request at 230.
    expect(limit).toHaveBeenLastCalledWith(240_000);
  });

  it("is saved through a hidden link that is gone after the click, and its address is released a minute later", () => {
    vi.useFakeTimers();
    const file = new Blob([CSV], { type: "text/csv" });

    saveFile(file, NAME);

    expect(saved).toEqual([{ name: NAME, file }]);
    expect(document.querySelector("a[download]")).toBeNull();
    vi.advanceTimersByTime(59_999);
    expect(released).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(released).toEqual(["blob:test/1"]);
  });
});
