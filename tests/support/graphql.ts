import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSchema, graphql, GraphQLError, Kind, parse, validate, visit } from "graphql";
import type { DocumentNode, FragmentDefinitionNode, SelectionSetNode } from "graphql";
import { http } from "msw";
import type { GraphqlError } from "../../src/api/graphql-problem";
import { API_BASE, recordViolations, reply } from "./contract";

// market-data's GraphQL endpoint for the tests: a query runs against the copy of its schema, so an answer has exactly
// the fields asked for. What the service would refuse is recorded and fails the test, like a breach of an OpenAPI file.

export const GRAPHQL_SCHEMA_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "../../contracts/market-data.graphql");
const schema = buildSchema(readFileSync(GRAPHQL_SCHEMA_FILE, "utf8"));

/** market-data's defaults: GRAPHQL_MAX_DEPTH, GRAPHQL_MAX_COMPLEXITY, and its fixed limits on reads and selections. */
const LIMITS = { depth: 5, cost: 5000, reads: 20, selections: 200 };
const READ_COST = 20;

type Variables = Record<string, unknown>;

/** What a query costs by the README of market-data: 1 a field, 20 more a read, and what is in a list once for every row asked for. */
export function measure(document: DocumentNode, variables: Variables) {
  const fragments = new Map(document.definitions.filter((node): node is FragmentDefinitionNode => node.kind === Kind.FRAGMENT_DEFINITION).map((node) => [node.name.value, node]));
  let reads = 0;
  const ofSet = (set: SelectionSetNode, level: number, rows: number): { depth: number; cost: number } => {
    let depth = 0;
    let cost = 0;
    for (const node of set.selections) {
      if (node.kind !== Kind.FIELD) {
        const inner = node.kind === Kind.FRAGMENT_SPREAD ? fragments.get(node.name.value)?.selectionSet : node.selectionSet;
        if (!inner) continue;
        const found = ofSet(inner, level, rows);
        depth = Math.max(depth, found.depth);
        cost += found.cost;
        continue;
      }
      const reading = level === 1 || node.name.value === "history";
      if (reading) reads += 1;
      const size = node.arguments?.find((argument) => argument.name.value === "first")?.value;
      const asked = size?.kind === Kind.VARIABLE ? Number(variables[size.name.value]) : size?.kind === Kind.INT ? Number(size.value) : 100;
      const below = node.selectionSet ? ofSet(node.selectionSet, level + 1, reading ? asked : rows) : { depth: 0, cost: 0 };
      const times = node.name.value === "items" || node.name.value === "buckets" ? rows : 1;
      depth = Math.max(depth, below.depth + 1);
      cost += (reading ? 1 + READ_COST + Math.max(below.cost, asked) : 1 + below.cost) * times;
    }
    return { depth, cost };
  };
  const size = { depth: 0, cost: 0 };
  let selections = 0;
  const count = () => void (selections += 1);
  visit(document, { Field: count, FragmentSpread: count, InlineFragment: count });
  for (const node of document.definitions) if (node.kind === Kind.OPERATION_DEFINITION) Object.assign(size, ofSet(node.selectionSet, 1, 1));
  return { ...size, reads, selections };
}

/** What market-data would refuse in a request; empty when nothing. */
export function checkQuery(query: string, variables: Variables): string[] {
  const document = parse(query);
  const size = measure(document, variables);
  const over = (Object.keys(LIMITS) as (keyof typeof LIMITS)[]).filter((name) => size[name] > LIMITS[name]);
  return [...validate(schema, document).map((error) => error.message), ...over.map((name) => `${name} ${size[name]} is over ${LIMITS[name]}`)].map((text) => `GraphQL query: ${text}`);
}

/** A failed field, as market-data words it: throw it from a resolver. */
export const fieldError = (message: string, extensions: NonNullable<GraphqlError["extensions"]>): GraphQLError => new GraphQLError(message, { extensions });

/** A request refused as a whole. */
export const refusal = (status: number, code: string, message: string, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify({ errors: [{ message, extensions: { code, status } }] }), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });

interface Resolvers {
  markets?: (args: { first?: number; after?: string | null }) => unknown;
  history?: (args: { marketId: string; interval: string; from: string; first: number }) => unknown;
}

/** The endpoint with these answers for its queries, or with a refusal of every request. */
export function graphqlHandler(answers: Resolvers | (() => Response)) {
  return http.post(`${API_BASE}/v1/market-data/graphql`, async ({ request }) => {
    const { query, variables = {}, ...others } = (await request.json()) as { query: string; variables?: Variables };
    const missing = ["Authorization", "X-Correlation-Id"].filter((name) => !request.headers.get(name));
    recordViolations([...missing.map((name) => `GraphQL request: ${name} is missing`), ...Object.keys(others).map((name) => `GraphQL request: ${name} is not expected`), ...checkQuery(query, variables)]);
    if (typeof answers === "function") return answers();
    const { data, errors } = await graphql({ schema, source: query, rootValue: answers, variableValues: variables });
    // A failure without a code is a fixture that does not fit the schema, or variables that do not.
    recordViolations((errors ?? []).filter((error) => error.extensions["code"] === undefined).map((error) => `GraphQL answer: ${error.message}`));
    return reply(200, { data, ...(errors ? { errors } : {}) });
  });
}
