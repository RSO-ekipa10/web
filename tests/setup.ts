import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Every test starts from an empty page, real timers, no stored session and no title.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  // A test that fakes the global "jest" (Testing Library then drives Jest's timers) must not leave it behind.
  Reflect.deleteProperty(globalThis, "jest");
  sessionStorage.clear();
  document.title = "";
});
