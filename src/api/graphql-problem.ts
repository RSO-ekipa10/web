import type { ProblemDetails } from "./types";

/** An entry of a GraphQL answer's `errors`; market-data puts the code and the status of its REST problem into `extensions`. */
export interface GraphqlError {
  message: string;
  path?: (string | number)[];
  extensions?: { code?: string; status?: number; retryAfterSeconds?: number };
}

/** The entry as a problem, which is how the pages show every failure. */
export const problemOf = ({ message, extensions }: GraphqlError): ProblemDetails => ({
  type: "about:blank",
  title: "Market data could not answer",
  status: extensions?.status ?? 0,
  detail: message,
  ...(extensions?.code === undefined ? {} : { code: extensions.code }),
});

/** The problem of a request that the GraphQL endpoint refused as a whole, or null for any other body. */
export function problemFromGraphql(body: unknown): ProblemDetails | null {
  const errors = (body as { errors?: unknown } | null)?.errors;
  const first = Array.isArray(errors) ? (errors[0] as GraphqlError | undefined) : undefined;
  return typeof first?.message === "string" ? problemOf(first) : null;
}
