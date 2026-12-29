import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

// What the files of the chart and of nginx allow. A policy with a hole, or one that shuts a Pod off from its neighbours,
// still lints and renders.

const file = (path: string): string => readFileSync(resolve(__dirname, "..", path), "utf8");
const chart = (path: string): string => file(`helm/${path}`);

const policy = chart("templates/networkpolicy.yaml");
const [incoming = "", outgoing = ""] = policy.split(/^ {2}egress:$/m);
/** The rules for outgoing connections: the text from each "- to:" to the next. */
const ways = outgoing.split(/^ {4}- to:\n/m).slice(1);

describe("the NetworkPolicy", () => {
  it("limits both directions, and leaves out the smoke test, which asks the Service from outside", () => {
    expect(incoming).toMatch(/^ {2}policyTypes: \["Ingress", "Egress"\]$/m);
    expect(incoming).toContain("{ key: app.kubernetes.io/component, operator: NotIn, values: [smoke-test] }");
  });

  it("opens three ways in: the gateway's Pods in its namespace, the Pods of web and the smoke test", () => {
    const sources = incoming.slice(incoming.indexOf("from:")).split(/^ {8}- /m).slice(1);
    expect(sources).toHaveLength(3);
    const [gateway = "", peers = "", smokeTest = ""] = sources;
    // One entry with both selectors: as two, every Pod of the namespace would come in, and the gateway's labels from anywhere.
    expect(gateway).toMatch(/^namespaceSelector:\n.*gatewayNamespaceLabels.*\n {10}podSelector:\n.*gatewayPodLabels/);
    expect(peers).toContain('{{- include "web.selectorLabels" .');
    expect(smokeTest).toContain("app.kubernetes.io/component: smoke-test");
    expect((parse(chart("values.yaml")) as { networkPolicy: unknown }).networkPolicy).toMatchObject({
      gatewayNamespaceLabels: { "kubernetes.io/metadata.name": "gateway" },
      gatewayPodLabels: { "app.kubernetes.io/name": "traefik" },
    });
  });

  it("opens two ways out: the Pods of web, for the files of the other version, and DNS, which finds them", () => {
    expect(ways).toHaveLength(2);
    const [peers = "", dns = ""] = ways;
    expect(peers).toContain('{{- include "web.selectorLabels" .');
    expect(peers).toContain("- { port: {{ .Values.service.port }}, protocol: TCP }");
    expect(dns).toContain("kubernetes.io/metadata.name: kube-system");
    expect([...dns.matchAll(/port: (\d+), protocol: (\w+)/g)].map(([, port, protocol]) => `${port}/${protocol}`)).toEqual(["53/UDP", "53/TCP"]);
    expect(outgoing).not.toContain("ipBlock");
  });

  it("writes no address of a visitor into the log of nginx", () => {
    const format = /log_format main ([^;]+);/.exec(file("nginx/nginx.conf"))?.[1];
    expect(format).toContain("$status");
    expect(format).not.toMatch(/forwarded|real_?ip/i);
  });

  it("covers everything nginx connects to: the port of the peers is the Service's", () => {
    const { service } = parse(chart("values.yaml")) as { service: { port: number } };
    const targets = [...file("nginx/default.conf.template").matchAll(/^\s*proxy_pass (\S+);$/gm)].map(([, target]) => target);
    expect(targets).toEqual([`http://$peers:${service.port}$request_uri`]);
  });

  it("is on in prod", () => {
    expect((parse(chart("values-prod.yaml")) as { networkPolicy: unknown }).networkPolicy).toEqual({ enabled: true });
  });
});

describe("the Content-Security-Policy", () => {
  // The tokens lie in the sessionStorage, so a foreign script on the page could take them.
  it("is the one that keeps foreign scripts, frames and addresses away", () => {
    const [policyText = "", ...others] = [...file("nginx/default.conf.template").matchAll(/add_header Content-Security-Policy "([^"]*)" always;/g)].map(([, text]) => text);
    expect(others).toEqual([]);
    expect(Object.fromEntries(policyText.split("; ").map((part) => [part.split(" ")[0], part.split(" ").slice(1).join(" ")]))).toEqual({
      "default-src": "'self'",
      "script-src": "'self'",
      "style-src": "'self'",
      "img-src": "'self' data:",
      "font-src": "'self'",
      "connect-src": "'self' ${CHANCE_ISSUER_ORIGIN} ${CHANCE_AUDIT_EXPORT_ORIGIN}",
      "manifest-src": "'self'",
      "worker-src": "'none'",
      "frame-src": "'none'",
      "object-src": "'none'",
      "frame-ancestors": "'none'",
      "base-uri": "'self'",
      "form-action": "'self'",
    });
  });

  /** The script of the image with this config.json, up to what it exports or its refusal. */
  function origins(config: object): string {
    const folder = mkdtempSync(join(tmpdir(), "web-csp-"));
    try {
      writeFileSync(join(folder, "config.json"), JSON.stringify(config, null, 2));
      const script = file("nginx/18-chance-csp.envsh").replace("/usr/share/nginx/html/config.json", join(folder, "config.json"));
      const run = spawnSync("sh", ["-c", `${script}\nprintf '%s|%s' "$CHANCE_ISSUER_ORIGIN" "$CHANCE_AUDIT_EXPORT_ORIGIN" >&3`], { stdio: ["ignore", "ignore", "ignore", "pipe"], encoding: "utf8" });
      return run.status === 0 ? String(run.output[3]) : "refused";
    } finally {
      rmSync(folder, { recursive: true });
    }
  }

  it.each([
    [{ issuer: "https://login.example/realms/chance" }, "https://login.example|"],
    [{ issuer: "http://localhost:8080/realms/chance", auditExportUrl: "https://export.example:444/api" }, "http://localhost:8080|https://export.example:444"],
    [{ issuer: "*" }, "refused"],
    [{ issuer: "https://login.example; script-src *" }, "refused"],
    [{ issuer: "https://login.example", auditExportUrl: "https://*" }, "refused"],
    [{}, "refused"],
  ])("takes its addresses from config.json, and only plain ones: %j", (config, expected) => {
    expect(origins(config)).toBe(expected);
  });
});
