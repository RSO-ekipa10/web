import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError } from "../src/api/errors";
import { ProblemDisplay } from "../src/components/ProblemDisplay";
import { describeWait } from "../src/lib/format";
import { newIdempotencyKey, randomId } from "../src/lib/ids";

const problem = (extra: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) =>
  new ApiError({ status: 400, type: "about:blank", title: "The request was not accepted", detail: "The slug is taken.", ...extra });

describe("ProblemDisplay", () => {
  it("shows the title, the detail, the fields at fault, the wait and the reference", () => {
    render(<ProblemDisplay error={problem({ fieldErrors: [{ field: "slug", message: "is taken" }], retryAfterSeconds: 30, correlationId: "corr-7" })} />);

    expect(screen.getByRole("alert")).toHaveTextContent("The request was not accepted");
    expect(screen.getByText("The slug is taken.")).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent("slug: is taken");
    expect(screen.getByText("Try again in about 30 seconds.")).toBeInTheDocument();
    expect(screen.getByText("Reference: corr-7")).toBeInTheDocument();
  });

  it("never shows raw JSON or a stack", () => {
    render(<ProblemDisplay error={problem({ detail: null })} />);
    expect(screen.getByRole("alert").textContent).not.toMatch(/[{}]|at .*\.ts/);
  });

  it("puts a heading above the problem's title, and does not say the same thing twice", () => {
    const { unmount } = render(<ProblemDisplay error={problem()} heading="The tenant could not be created" />);
    expect(screen.getByText("The tenant could not be created")).toBeInTheDocument();
    expect(screen.getByText("The request was not accepted")).toBeInTheDocument();
    unmount();

    render(<ProblemDisplay error={problem()} heading="The request was not accepted" />);
    expect(screen.getAllByText("The request was not accepted")).toHaveLength(1);
  });

  it("can leave the title out under a heading, but only when a detail says what happened", () => {
    const gone = problem({ status: 410, title: "Gone", detail: "The invite is used up." });
    const { unmount } = render(<ProblemDisplay error={gone} heading="You could not join" showTitle={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent("You could not joinThe invite is used up.");
    expect(screen.queryByText("Gone")).not.toBeInTheDocument();
    unmount();

    render(<ProblemDisplay error={problem({ status: 410, title: "Gone", detail: null })} heading="You could not join" showTitle={false} />);
    expect(screen.getByText("Gone")).toBeInTheDocument();
  });

  it("puts the page's advice in place of the answer's own, and of its wait", () => {
    render(<ProblemDisplay error={problem({ detail: "Try again in a moment.", retryAfterSeconds: 5 })} advice="Look for it first." />);
    expect(screen.getByRole("alert")).toHaveTextContent("The request was not acceptedLook for it first.");
    expect(screen.queryByText(/Try again/)).not.toBeInTheDocument();
  });

  it("shows a general message, or the heading, for an error that is no API problem", () => {
    const { unmount } = render(<ProblemDisplay error={new Error("TypeError: x is undefined")} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByRole("alert")).not.toHaveTextContent("x is undefined");
    unmount();

    render(<ProblemDisplay error="boom" heading="The list could not be loaded" />);
    expect(screen.getByRole("alert")).toHaveTextContent("The list could not be loaded");
  });
});

describe("helpers", () => {
  it("say a wait in words", () => {
    expect([0, 0.2, 1, 45, 119, 150].map(describeWait)).toEqual(["about 1 second", "about 1 second", "about 1 second", "about 45 seconds", "about 119 seconds", "about 3 minutes"]);
    expect([3600, 7200, 7201, 86_400].map(describeWait)).toEqual(["about 60 minutes", "about 120 minutes", "about 3 hours", "about 24 hours"]);
  });

  it("make version 4 UUIDs that differ", () => {
    const ids = new Set([randomId(), randomId(), newIdempotencyKey()]);
    expect(ids.size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
