import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { takeViolations } from "./support/contract";
import { server } from "./support/server";

// A whole run puts a jsdom app in every worker at once, and a first render then takes longer than the default second.
// A wait whose condition holds ends at once, so only a failing test waits the full three.
configure({ asyncUtilTimeout: 3000 });

// A request no test described fails the test: no test reaches a real network.
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));

// Every test starts from an empty page, real timers, no stored session, no title and no mock handlers of its own.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  // A test that fakes the global "jest" (Testing Library then drives Jest's timers) must not leave it behind.
  Reflect.deleteProperty(globalThis, "jest");
  server.resetHandlers();
  sessionStorage.clear();
  document.title = "";
  // A request or an answer that breaks the services' OpenAPI files fails the test.
  const violations = takeViolations();
  if (violations.length > 0) throw new Error(`The mock API saw contract violations:\n${violations.join("\n")}`);
});

afterAll(() => server.close());
