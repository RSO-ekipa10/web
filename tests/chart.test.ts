import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

// What the chart's files say about the network. A policy with a hole, or one that shuts a Pod off from its neighbours,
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

  it("opens two ways out: the Pods of web, for the files of the other version, and DNS, which finds them", () => {
    expect(ways).toHaveLength(2);
    const [peers = "", dns = ""] = ways;
    expect(peers).toContain('{{- include "web.selectorLabels" .');
    expect(peers).toContain("- { port: {{ .Values.service.port }}, protocol: TCP }");
    expect(dns).toContain("kubernetes.io/metadata.name: kube-system");
    expect([...dns.matchAll(/port: (\d+), protocol: (\w+)/g)].map(([, port, protocol]) => `${port}/${protocol}`)).toEqual(["53/UDP", "53/TCP"]);
    expect(outgoing).not.toContain("ipBlock");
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
