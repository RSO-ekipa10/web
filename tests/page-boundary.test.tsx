import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { quietHandlers, traderOidc } from "./support/fixtures";
import { renderApp } from "./support/render";
import { server } from "./support/server";

const page = vi.hoisted(() => ({ breaks: true }));
vi.mock("../src/pages/markets/MarketsPage", () => ({
  MarketsPage: () => {
    if (page.breaks) throw new Error("Cannot read properties of undefined");
    return <h1>Markets</h1>;
  },
}));

beforeEach(() => {
  page.breaks = true;
  server.use(...quietHandlers());
  // React reports what the boundary caught.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const open = async (name: string) => userEvent.setup().click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name }));

it("keeps a page that breaks to itself: the menu stays and leads to the other pages and back", async () => {
  renderApp({ user: traderOidc(), path: "/markets" });
  expect(await heading("This page cannot be shown")).toBeInTheDocument();
  expect(screen.getByRole("alert")).not.toHaveTextContent("Cannot read properties");

  await open("Profile");
  expect(await heading("Profile")).toBeInTheDocument();
  await open("Markets");
  expect(await heading("This page cannot be shown")).toBeInTheDocument();
});

it("shows the page again when a new try works", async () => {
  renderApp({ user: traderOidc(), path: "/markets" });
  await heading("This page cannot be shown");
  page.breaks = false;
  await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
  expect(await heading("Markets")).toBeInTheDocument();
});
