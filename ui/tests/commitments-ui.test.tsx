// @vitest-environment jsdom
// The activate, pause and archive dialogs (B005), driven through fetch. What
// matters: the commitments and chosen role show before confirmation, the full
// state offers the four choices, nothing is written until the user confirms, and a
// failed request leaves the dialog open with the chosen role and typed reason.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./support/dom-matchers";
import { ActivateDialog, ReleaseDialog } from "@/components/subquests/CommitmentDialogs";
import type { Commitment, Commitments } from "@/libs/commitments/contract";

type Call = { url: string; method: string; body: any };
let calls: Call[];
let handler: (call: Call) => Response | Error | Promise<Response>;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [NEW, P, S] = [id(1), id(2), id(3)];

const item = (itemId: string, title: string, role: "primary" | "secondary"): Commitment => ({
  id: itemId,
  title,
  questId: id(10),
  questTitle: role === "primary" ? "Writing" : "Fitness",
  stageId: id(20),
  role,
});

const NONE: Commitments = { revision: 0, primary: null, secondary: null };
const ONE: Commitments = { revision: 1, primary: item(P, "Newsletter", "primary"), secondary: null };
const FULL: Commitments = {
  revision: 2,
  primary: item(P, "Newsletter", "primary"),
  secondary: item(S, "Half marathon", "secondary"),
};

/** Answers GET /api/commitments with `current`, and anything else with `writeAnswer`. */
function server(current: () => Commitments, writeAnswer: (call: Call) => Response | Promise<Response>) {
  handler = (call) => (call.method === "GET" ? reply(200, current()) : writeAnswer(call));
}

beforeEach(() => {
  calls = [];
  handler = () => reply(500, { error: "Something went wrong", code: "server_error" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      const call = {
        url,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const answer = await handler(call);
      if (answer instanceof Error) throw answer;
      return answer;
    })
  );
  // Headless UI measures elements; jsdom has no ResizeObserver.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const writes = () => calls.filter((c) => c.method !== "GET");
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (name: string | RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const reasonBox = () => screen.getByLabelText("Reason (optional)") as HTMLTextAreaElement;

function openActivate(props: Partial<React.ComponentProps<typeof ActivateDialog>> = {}) {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  render(
    <ActivateDialog
      open
      subquest={{ id: NEW, title: "Strength block" }}
      onClose={onClose}
      onChanged={onChanged}
      {...props}
    />
  );
  return { onClose, onChanged };
}

describe("activating with nothing active", () => {
  it("shows the commitments and the primary role, then activates on confirm", async () => {
    server(() => NONE, () => reply(200, ONE));
    const { onChanged, onClose } = openActivate();

    expect(screen.getByRole("heading", { name: "Activate project" })).toBeInTheDocument();
    await screen.findByText("Your active projects");
    expect(screen.getByText(/Strength block/)).toBeInTheDocument();
    expect(screen.getByText(/first active project is always primary/)).toBeInTheDocument();
    expect(writes()).toEqual([]);

    click("Activate as Primary");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes()).toEqual([
      {
        url: "/api/commitments/activate",
        method: "POST",
        body: { subquestId: NEW, role: "primary", revision: 0 },
      },
    ]);
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("activating with a primary", () => {
  it("lists it and offers Secondary or replacing it, with Secondary chosen", async () => {
    server(() => ONE, () => reply(200, FULL));
    const { onClose } = openActivate();

    await screen.findByText("Newsletter");
    expect(screen.getByText("(Writing)")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Secondary" })).toBeChecked();

    click("Activate as Secondary");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes()[0].body).toEqual({ subquestId: NEW, role: "secondary", revision: 1 });
  });

  it("replaces the primary with a reason", async () => {
    server(() => ONE, () => reply(200, ONE));
    const { onClose } = openActivate();
    await screen.findByText("Newsletter");

    choose(/Replace one/);
    type(reasonBox(), "Deadline moved");
    click("Replace project");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes()[0]).toMatchObject({
      url: "/api/commitments/replace",
      body: { outgoingId: P, incomingId: NEW, role: "primary", revision: 1, reason: "Deadline moved" },
    });
  });
});

describe("activating with both roles full", () => {
  it("says so and offers pause, complete, replace or leave in backlog", async () => {
    server(() => FULL, () => reply(200, FULL));
    openActivate();

    await screen.findByText("You already have a primary and a secondary project.");
    const group = screen.getByRole("group", { name: "What would you like to do?" });
    expect(within(group).getAllByRole("radio").map((r) => (r.parentElement as HTMLElement).textContent)).toEqual([
      "Pause one",
      "Complete one",
      "Replace one",
      "Leave in backlog",
    ]);
    // Nothing is chosen for the user, and nothing can be confirmed yet.
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(writes()).toEqual([]);
  });

  it("leaves the project in the backlog with no write", async () => {
    server(() => FULL, () => reply(200, FULL));
    const { onClose } = openActivate();
    await screen.findByText("You already have a primary and a secondary project.");

    choose("Leave in backlog");
    click("Leave in backlog");

    expect(onClose).toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("names the project that will be promoted before the primary is paused", async () => {
    server(() => FULL, () => reply(200, ONE));
    openActivate();
    await screen.findByText("You already have a primary and a secondary project.");

    choose("Pause one");
    expect(screen.getByText("Half marathon will become your primary project.")).toBeInTheDocument();

    choose(/Secondary: Half marathon/);
    expect(screen.queryByText(/will become your primary project/)).toBeNull();
  });

  it("pauses one, then asks for an explicit confirmation of the activation", async () => {
    const after: Commitments = { revision: 3, primary: item(S, "Half marathon", "primary"), secondary: null };
    server(() => FULL, (call) => reply(200, call.url.endsWith("/release") ? after : FULL));
    const { onClose, onChanged } = openActivate();
    await screen.findByText("You already have a primary and a secondary project.");

    choose("Pause one");
    type(reasonBox(), "Injury");
    click("Pause project");

    // Released, but nothing activated: the activation step is shown again.
    await screen.findByText(/Newsletter is now paused/);
    expect(writes()).toEqual([
      {
        url: "/api/commitments/release",
        method: "POST",
        body: { subquestId: P, to: "paused", revision: 2, reason: "Injury" },
      },
    ]);
    expect(onClose).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Half marathon")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Secondary" })).toBeChecked();
    expect(reasonBox).toThrow(); // the release reason does not carry over

    click("Activate as Secondary");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes()[1]).toMatchObject({
      url: "/api/commitments/activate",
      body: { subquestId: NEW, role: "secondary", revision: 3 },
    });
  });

  it("completes the chosen secondary", async () => {
    server(() => FULL, () => reply(200, ONE));
    openActivate();
    await screen.findByText("You already have a primary and a secondary project.");

    choose("Complete one");
    choose(/Secondary: Half marathon/);
    click("Complete project");

    await screen.findByText(/Half marathon is now completed/);
    expect(writes()[0].body).toEqual({ subquestId: S, to: "completed", revision: 2, reason: "" });
  });

  it("replaces the secondary, giving the new project the primary role", async () => {
    server(() => FULL, () => reply(200, FULL));
    const { onClose } = openActivate();
    await screen.findByText("You already have a primary and a secondary project.");

    choose("Replace one");
    choose(/Secondary: Half marathon/);
    choose("Primary");
    expect(screen.getByText(/Half marathon will be paused and Strength block will be your/)).toBeInTheDocument();
    click("Replace project");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes()[0].body).toEqual({
      outgoingId: S,
      incomingId: NEW,
      role: "primary",
      revision: 2,
      reason: "",
    });
  });
});

describe("a recoverable failure", () => {
  it("keeps the dialog, the chosen role and the typed reason after a stale 409, and asks again", async () => {
    const newer: Commitments = {
      revision: 5,
      primary: item(P, "Newsletter", "primary"),
      secondary: item(S, "Half marathon", "secondary"),
    };
    server(() => FULL, () =>
      reply(409, {
        error: "Your commitments changed. Review them and confirm again.",
        code: "stale",
        commitments: newer,
      })
    );
    const { onClose, onChanged } = openActivate();
    await screen.findByText("You already have a primary and a secondary project.");

    choose("Replace one");
    choose(/Secondary: Half marathon/);
    choose("Primary");
    type(reasonBox(), "A long reason I typed");
    click("Replace project");

    await screen.findByText("Your commitments changed. Review them and confirm again.");
    expect(onClose).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: "Replace one" })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Secondary: Half marathon/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Primary" })).toBeChecked();
    expect(reasonBox()).toHaveValue("A long reason I typed");
    // The buttons work again, and nothing was resent on its own.
    expect(screen.getByRole("button", { name: "Replace project" })).toBeEnabled();
    expect(writes()).toHaveLength(1);

    // Confirming again uses the revision from the 409.
    server(() => newer, () => reply(200, newer));
    click("Replace project");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes()[1].body).toMatchObject({ revision: 5, reason: "A long reason I typed" });
  });

  it("shows another 409 as an error, with the commitments it carries", async () => {
    server(() => ONE, () =>
      reply(409, {
        error: "You already have a primary and a secondary project.",
        code: "capacity",
        commitments: FULL,
      })
    );
    const { onClose } = openActivate();
    await screen.findByText("Newsletter");
    click("Activate as Secondary");

    // The third activation is refused, so the four choices appear.
    await screen.findByRole("group", { name: "What would you like to do?" });
    expect(screen.getByRole("alert")).toHaveTextContent("You already have a primary and a secondary project.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ["a network failure", () => new Error("offline"), /Could not reach the server/],
    ["a server error", () => reply(500, { error: "boom", code: "server_error" }), /Something went wrong/],
    ["a missing project", () => reply(404, { error: "Not found.", code: "not_found" }), /not found/],
    ["a signed-out session", () => reply(401, { error: "Unauthorized", code: "unauthorized" }), /signed out/],
  ])("keeps the input after %s", async (_name, answer, message) => {
    handler = (call) => (call.method === "GET" ? reply(200, FULL) : (answer() as Response));
    const { onClose } = openActivate();
    await screen.findByText("You already have a primary and a secondary project.");

    choose("Pause one");
    type(reasonBox(), "Keep me");
    click("Pause project");

    await screen.findByRole("alert");
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(onClose).not.toHaveBeenCalled();
    expect(reasonBox()).toHaveValue("Keep me");
    expect(screen.getByRole("radio", { name: "Pause one" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Pause project" })).toBeEnabled();
  });

  it("disables the buttons while the request runs", async () => {
    let finish: (response: Response) => void = () => {};
    handler = (call) =>
      call.method === "GET"
        ? reply(200, NONE)
        : new Promise<Response>((resolve) => {
            finish = resolve;
          });
    const { onClose } = openActivate();
    await screen.findByText("Your active projects");

    click("Activate as Primary");
    click("Activate as Primary"); // a second click does nothing

    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled());
    expect(writes()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Activate as Primary" })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finish(reply(200, ONE)));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("offers a retry when the commitments cannot be loaded, and writes nothing", async () => {
    handler = () => reply(500, { error: "boom", code: "server_error" });
    openActivate();

    await screen.findByText("Could not load your commitments.");
    expect(screen.queryByRole("button", { name: /Activate as/ })).toBeNull();

    server(() => NONE, () => reply(200, ONE));
    click("Retry");
    await screen.findByText("Your active projects");
    expect(writes()).toEqual([]);
  });
});

describe("pausing or archiving an active project", () => {
  const open = (to: "paused" | "archived", projectId = P, title = "Newsletter") => {
    const onClose = vi.fn();
    const onChanged = vi.fn();
    render(
      <ReleaseDialog open to={to} subquest={{ id: projectId, title }} onClose={onClose} onChanged={onChanged} />
    );
    return { onClose, onChanged };
  };

  it("names the project that becomes primary, then pauses with the reason", async () => {
    server(() => FULL, () => reply(200, ONE));
    const { onClose } = open("paused");

    await screen.findByText("Half marathon will become your primary project.");
    type(reasonBox(), "Busy month");
    click("Pause project");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes()).toEqual([
      {
        url: "/api/commitments/release",
        method: "POST",
        body: { subquestId: P, to: "paused", revision: 2, reason: "Busy month" },
      },
    ]);
  });

  it("promises no promotion when the secondary is released", async () => {
    server(() => FULL, () => reply(200, ONE));
    open("archived", S, "Half marathon");

    await screen.findByText("Your active projects");
    expect(screen.queryByText(/will become your primary project/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Archive project" })).toBeInTheDocument();
  });

  it("keeps the typed reason when the revision is stale", async () => {
    server(() => FULL, () =>
      reply(409, {
        error: "Your commitments changed. Review them and confirm again.",
        code: "stale",
        commitments: { ...FULL, revision: 9 },
      })
    );
    const { onClose } = open("paused");
    await screen.findByText("Your active projects");
    type(reasonBox(), "Typed already");

    click("Pause project");

    await screen.findByText("Your commitments changed. Review them and confirm again.");
    expect(onClose).not.toHaveBeenCalled();
    expect(reasonBox()).toHaveValue("Typed already");
  });

  it("cannot be confirmed for a project that is no longer active", async () => {
    server(() => ONE, () => reply(200, ONE));
    open("paused", S, "Half marathon");

    await screen.findByText("This project is no longer active.");
    expect(screen.getByRole("button", { name: "Pause project" })).toBeDisabled();
  });
});
