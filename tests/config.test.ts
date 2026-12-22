import { describe, expect, it, vi } from "vitest";
import { ConfigError, loadConfig, parseConfig } from "../src/config/runtime-config";

const ISSUER = "https://login.chance.test/realms/chance";

describe("parseConfig", () => {
  it("keeps every setting the file gives", () => {
    const file = {
      issuer: ISSUER,
      clientId: "web-staging",
      apiBase: "https://api.chance.test",
      depositSuccessPath: "/paid",
      depositCancelPath: "/not-paid",
      auditExportUrl: "https://export.chance.test/api/audit-export",
    };
    expect(parseConfig(file)).toEqual(file);
  });

  it("needs only the issuer and fills the rest with what the other services expect", () => {
    expect(parseConfig({ issuer: "http://localhost:8081/realms/chance" })).toEqual({
      issuer: "http://localhost:8081/realms/chance",
      clientId: "web",
      apiBase: "",
      depositSuccessPath: "/deposits/success",
      depositCancelPath: "/deposits/cancelled",
    });
  });

  it("treats blank and null settings as left out", () => {
    const config = parseConfig({ issuer: ` ${ISSUER} `, clientId: "  ", apiBase: null, depositSuccessPath: "" });
    expect(config).toMatchObject({ issuer: ISSUER, clientId: "web", apiBase: "", depositSuccessPath: "/deposits/success" });
  });

  it("drops trailing slashes from the issuer and the API prefix", () => {
    expect(parseConfig({ issuer: `${ISSUER}/` }).issuer).toBe(ISSUER);
    expect(parseConfig({ issuer: ISSUER, apiBase: "https://api.chance.test//" }).apiBase).toBe("https://api.chance.test");
    expect(parseConfig({ issuer: ISSUER, apiBase: "/edge/" }).apiBase).toBe("/edge");
  });

  it.each([[[]], ["config"], [null], [42]])("refuses %j as the whole file", (file) => {
    expect(() => parseConfig(file)).toThrow(new ConfigError("config.json must hold one JSON object"));
  });

  it.each([
    [{}, '"issuer" is required'],
    [{ issuer: "   " }, '"issuer" is required'],
    [{ issuer: ["https://a.test"] }, '"issuer" must be a string'],
    [{ issuer: "login.chance.test/realms/chance" }, '"issuer" must be an absolute http or https address'],
    [{ issuer: "javascript:alert(1)" }, '"issuer" must be an absolute http or https address'],
    [{ issuer: ISSUER, clientId: 7 }, '"clientId" must be a string'],
  ])("refuses the issuer or client of %j", (file, message) => {
    expect(() => parseConfig(file)).toThrow(`config.json: ${message}`);
  });

  it.each([
    ["apiBase", "v1"],
    ["apiBase", "//elsewhere.test"],
    ["apiBase", "ws://api.chance.test"],
    ["depositSuccessPath", "paid"],
    ["depositSuccessPath", "https://elsewhere.test/paid"],
    ["depositCancelPath", "//elsewhere.test/x"],
    ["depositCancelPath", "/\\elsewhere.test"],
  ])("refuses %s %j, which is no address of this site or of an API", (name, value) => {
    expect(() => parseConfig({ issuer: ISSUER, [name]: value })).toThrow(`config.json: "${name}"`);
  });

  describe("auditExportUrl", () => {
    const exportUrl = (value: unknown) => parseConfig({ issuer: ISSUER, auditExportUrl: value }).auditExportUrl;

    it.each([[undefined], [null], [""], ["   "]])("is left out for %j", (value) => {
      expect("auditExportUrl" in parseConfig({ issuer: ISSUER, auditExportUrl: value })).toBe(false);
    });

    it("takes an https address and drops the slashes at its end", () => {
      expect(exportUrl(" https://export.chance.test/api/audit-export ")).toBe("https://export.chance.test/api/audit-export");
      expect(exportUrl("https://export.chance.test:8443/api/audit-export//")).toBe("https://export.chance.test:8443/api/audit-export");
    });

    it("takes plain http on this machine only, where a local function host runs", () => {
      expect(exportUrl("http://localhost:7071/api/audit-export")).toBe("http://localhost:7071/api/audit-export");
      expect(exportUrl("http://127.0.0.1:7071/api/audit-export/")).toBe("http://127.0.0.1:7071/api/audit-export");
    });

    it.each([
      ["no address", "api/audit-export"],
      ["another scheme", "ftp://export.chance.test/api/audit-export"],
      ["plain http to another machine", "http://export.chance.test/api/audit-export"],
      ["plain http to a name that only starts like localhost", "http://localhost.chance.test/api/audit-export"],
      ["a query", "https://export.chance.test/api/audit-export?code=key"],
      ["an empty query", "https://export.chance.test/api/audit-export?"],
      ["a fragment", "https://export.chance.test/api/audit-export#top"],
      ["a user", "https://admin@export.chance.test/api/audit-export"],
      ["a user and a password", "https://admin:secret@export.chance.test/api/audit-export"],
    ])("refuses %s", (_what, value) => {
      expect(() => exportUrl(value)).toThrow(ConfigError);
      expect(() => exportUrl(value)).toThrow('config.json: "auditExportUrl" must be an https address (http only on localhost) without a query, a fragment or a user');
    });

    it("refuses a value that is no text", () => {
      expect(() => exportUrl(["https://export.chance.test/api/audit-export"])).toThrow('config.json: "auditExportUrl" must be a string');
    });
  });

  it("throws ConfigError, so the start page can tell it from a crash", () => {
    const error: unknown = (() => {
      try {
        parseConfig({});
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).name).toBe("ConfigError");
  });
});

describe("loadConfig", () => {
  const serving = (answer: () => Response) => vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(answer()));

  it("fetches /config.json past every cache and checks it", async () => {
    const fetchFake = serving(() => Response.json({ issuer: ISSUER }));
    await expect(loadConfig(fetchFake)).resolves.toMatchObject({ issuer: ISSUER, clientId: "web" });
    expect(fetchFake).toHaveBeenCalledWith("/config.json", expect.objectContaining({ cache: "no-store" }));
  });

  it("can read the file from another address", async () => {
    const fetchFake = serving(() => Response.json({ issuer: ISSUER }));
    await loadConfig(fetchFake, "https://cdn.chance.test/config.json");
    expect(fetchFake.mock.calls[0]?.[0]).toBe("https://cdn.chance.test/config.json");
  });

  it("uses the global fetch when it is given none", async () => {
    const fetchFake = serving(() => Response.json({ issuer: ISSUER }));
    vi.stubGlobal("fetch", fetchFake);
    try {
      await expect(loadConfig()).resolves.toMatchObject({ issuer: ISSUER });
      expect(fetchFake).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    [404, "config.json could not be loaded: HTTP 404"],
    [503, "config.json could not be loaded: HTTP 503"],
  ])("names the HTTP status %i", async (status, message) => {
    await expect(loadConfig(serving(() => new Response(null, { status })))).rejects.toThrow(message);
  });

  it("says when the answer is not JSON", async () => {
    await expect(loadConfig(serving(() => new Response("<!doctype html>")))).rejects.toThrow("config.json is not valid JSON");
  });

  it("says when the server cannot be reached", async () => {
    const unreachable = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(loadConfig(unreachable)).rejects.toThrow("the server did not answer");
  });

  it("gives up on a server that takes the request and stays silent", async () => {
    const silent = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
        }),
    );
    await expect(loadConfig(silent, "/config.json", 20)).rejects.toThrow("the server did not answer");
  });

  it("tells an answer that broke off from one that is not JSON", async () => {
    const cut = new ReadableStream({ start: (stream) => stream.error(new TypeError("network error")) });
    await expect(loadConfig(serving(() => new Response(cut)))).rejects.toThrow("the answer broke off");
  });

  it("passes on the name of a wrong setting", async () => {
    await expect(loadConfig(serving(() => Response.json({ issuer: "nope" })))).rejects.toThrow('"issuer"');
  });
});
