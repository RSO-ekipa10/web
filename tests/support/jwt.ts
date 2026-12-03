const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** An unsigned JWT: the browser reads only the payload, so no test needs a key. */
export const makeJwt = (claims: Record<string, unknown>): string => [encode({ alg: "none", typ: "JWT" }), encode(claims), "unsigned"].join(".");
