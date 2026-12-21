// @vitest-environment jsdom
// The routines screen (B010), driven through fetch. What matters: planned time shows
// as frequency times minutes, going over only warns, a missed day shows nothing,
// pausing hides the practice button, and no failure loses what the user typed.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./support/dom-matchers";
import RoutinesScreen from "@/components/routines/RoutinesScreen";
import type { Routine, RoutinesList } from "@/libs/routines/contract";

type Call = { url: string; method: string; body: any };
let calls: Call[];
type Answer = Response | Error | Promise<Response | Error>;
let handler: (call: Call) => Answer;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [CYCLE, PRIMARY, SECONDARY] = [id(1), id(2), id(3)];

const routine = (over: Partial<Routine> = {}): Routine => ({
  id: id(10),
  cycleId: CYCLE,
  commitmentId: PRIMARY,
  name: "Morning writing",
  cue: "After coffee",
  weekdays: [1, 3, 5],
  sessionMinutes: 20,
  minimumVersion: "Write one analogy",
  startTime: null,
  timezone: null,
  status: "active",
  weeklyMinutes: 60,
  revision: 1,
  createdAt: "2026-12-20T10:00:00Z",
  updatedAt: "2026-12-20T10:00:00Z",
  ...over,
});

const list = (routines: Routine[] = [], setAside = 60): RoutinesList => {
  const planned = routines.filter((r) => r.status === "active").reduce((n, r) => n + r.weeklyMinutes, 0);
  return {
    cycle: { id: CYCLE, status: "current", startDate: "2026-12-20", reviewDate: "2027-01-03", timezone: "UTC" },
    commitments: [
      {
        id: PRIMARY,
        role: "primary",
        subquestId: id(20),
        title: "Newsletter",
        allocationMinutes: 300,
        routineMinutes: setAside,
        plannedMinutes: planned,
        overBudget: planned > setAside,
        routines,
      },
      {
        id: SECONDARY,
        role: "secondary",
        subquestId: id(21),
        title: "Half marathon",
        allocationMinutes: 120,
        routineMinutes: 0,
        plannedMinutes: 0,
        overBudget: false,
        routines: [],
      },
    ],
  };
};

const NO_CYCLE: RoutinesList = { cycle: null, commitments: [] };

/** Serves GET /api/routines from `state`; `write` answers everything else. */
function server(state: { data: RoutinesList }, write: (call: Call) => Answer = () => reply(500, {})) {
  handler = (call) =>
    call.method === "GET" && call.url === "/api/routines" ? reply(200, state.data) : write(call);
}

const writes = () => calls.filter((call) => call.method !== "GET");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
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
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

async function fillNewRoutine(minutes = "20") {
  type("Routine name", "Morning writing");
  type("Cue", "After coffee");
  for (const day of ["Monday", "Wednesday", "Friday"]) fireEvent.click(screen.getByLabelText(day));
  type("Minutes per session", minutes);
  type("Minimum version", "Write one analogy");
}

describe("loading and empty states", () => {
  it("shows loading first, then each project with its routines", async () => {
    server({ data: list([routine()]) });
    render(<RoutinesScreen />);
    expect(screen.getByText("Loading your routines…")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Primary: Newsletter" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Secondary: Half marathon" })).toBeInTheDocument();
    expect(screen.getByText("No routines yet for this project.")).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it("shows three mornings at 20 minutes as 60 planned weekly minutes", async () => {
    server({ data: list([routine()]) });
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });
    expect(screen.getByText(/Mon, Wed, Fri\. 3 days a week × 20 minutes = 60 minutes a week/)).toBeInTheDocument();
    expect(screen.getByText(/Planned routine time: 60 minutes a week/)).toBeInTheDocument();
    expect(screen.getByText("Minimum version: Write one analogy")).toBeInTheDocument();
    expect(screen.getByText("Cue: After coffee")).toBeInTheDocument();
  });

  it("never says a day was missed, late or overdue", async () => {
    server({ data: list([routine()]) });
    const { container } = render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });
    expect(container.textContent).not.toMatch(/overdue|missed|late|streak|behind/i);
  });

  it("points to starting a cycle when there is none", async () => {
    server({ data: NO_CYCLE });
    render(<RoutinesScreen />);
    const link = await screen.findByRole("link", { name: "Start a cycle" });
    expect(link).toHaveAttribute("href", "/dashboard/cycle");
  });

  it("shows a load error with Try again, and no routines as if there were none", async () => {
    handler = () => reply(500, { error: "Something went wrong", code: "server_error" });
    render(<RoutinesScreen />);
    expect(await screen.findByText("Could not load your routines.")).toBeInTheDocument();
    expect(screen.queryByText("No routines yet for this project.")).toBeNull();

    server({ data: list([routine()]) });
    click("Try again");
    expect(await screen.findByRole("heading", { name: "Morning writing" })).toBeInTheDocument();
  });

  it("offers sign-in when signed out", async () => {
    handler = () => reply(401, { error: "Unauthorized", code: "unauthorized" });
    render(<RoutinesScreen />);
    const link = await screen.findByRole("link", { name: "Sign in" });
    expect(link.getAttribute("href")).toContain("/signin");
  });
});

describe("the routine budget", () => {
  it("shows no warning when the routines fit what the cycle set aside", async () => {
    server({ data: list([routine()], 60) });
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });
    expect(screen.queryByText(/Your routines need/)).toBeNull();
  });

  it("only warns when they plan more, and still lets the user add more", async () => {
    server({ data: list([routine()], 45) });
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });
    expect(
      screen.getByText(/Your routines need 60 minutes a week; your plan set aside 45\./)
    ).toBeInTheDocument();
    for (const button of screen.getAllByRole("button", { name: /Add a routine/ })) expect(button).toBeEnabled();
  });

  it("does not count paused routines", async () => {
    server({ data: list([routine({ status: "paused" })], 0) });
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });
    expect(screen.queryByText(/Your routines need/)).toBeNull();
    expect(screen.getAllByText(/Planned routine time: 0 minutes a week/)).toHaveLength(2);
  });
});

describe("adding a routine", () => {
  async function open() {
    const state = { data: list() };
    server(state, () => reply(201, routine()));
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Primary: Newsletter" });
    fireEvent.click(screen.getAllByRole("button", { name: /Add a routine/ })[0]);
    return state;
  }

  it("shows a field error for zero or negative minutes, and sends nothing", async () => {
    await open();
    await fillNewRoutine("0");
    click("Add routine");
    expect(await screen.findByText("Enter a whole number of minutes from 1 to 1440.")).toBeInTheDocument();
    expect(screen.getByLabelText("Minutes per session")).toHaveAttribute("aria-invalid", "true");
    expect(writes()).toEqual([]);

    type("Minutes per session", "-5");
    click("Add routine");
    expect(screen.getByText("Enter a whole number of minutes from 1 to 1440.")).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it("needs a day, a name, a cue and a minimum version", async () => {
    await open();
    click("Add routine");
    expect(await screen.findByText("Choose at least one day.")).toBeInTheDocument();
    expect(screen.getAllByText("This field is required.").length).toBe(3);
    expect(writes()).toEqual([]);
  });

  it("sends the routine for that project, then reloads and says so", async () => {
    const state = await open();
    await fillNewRoutine();
    state.data = list([routine()]);
    click("Add routine");

    expect(await screen.findByText("Routine added.")).toBeInTheDocument();
    expect(writes()).toEqual([
      {
        url: "/api/routines",
        method: "POST",
        body: {
          commitmentId: PRIMARY,
          name: "Morning writing",
          cue: "After coffee",
          weekdays: [1, 3, 5],
          sessionMinutes: 20,
          minimumVersion: "Write one analogy",
          startTime: null,
          timezone: null,
        },
      },
    ]);
    expect(await screen.findByText(/3 days a week × 20 minutes = 60 minutes a week/)).toBeInTheDocument();
  });

  it("needs a time zone with a start time", async () => {
    await open();
    await fillNewRoutine();
    type("Start time (optional)", "07:30");
    click("Add routine");
    expect(await screen.findByText("Choose a time zone for the start time.")).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it.each([
    ["a server error", () => reply(500, { error: "Something went wrong", code: "server_error" })],
    ["a lost connection", () => new Error("offline")],
    ["a 404", () => reply(404, { error: "Not found.", code: "not_found" })],
    ["being signed out", () => reply(401, { error: "Unauthorized", code: "unauthorized" })],
    [
      "a replaced cycle",
      () => reply(409, { error: "This routine can no longer be changed.", code: "not_active" }),
    ],
  ])("keeps everything typed after %s, and Add routine works again", async (_label, answer) => {
    await open();
    await fillNewRoutine();
    handler = (call) => (call.method === "POST" ? answer() : reply(200, list()));
    click("Add routine");

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Routine name")).toHaveValue("Morning writing");
    expect(screen.getByLabelText("Cue")).toHaveValue("After coffee");
    expect(screen.getByLabelText("Minutes per session")).toHaveValue("20");
    expect(screen.getByLabelText("Minimum version")).toHaveValue("Write one analogy");
    expect(screen.getByLabelText("Monday")).toBeChecked();
    expect(screen.getByLabelText("Tuesday")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Add routine" })).toBeEnabled();
  });

  it("puts a server field error under its field", async () => {
    await open();
    await fillNewRoutine();
    handler = (call) =>
      call.method === "POST"
        ? reply(400, { error: "Check the highlighted fields.", code: "invalid", fieldErrors: { cue: "Server says no." } })
        : reply(200, list());
    click("Add routine");
    expect(await screen.findByText("Server says no.")).toBeInTheDocument();
    expect(screen.getByLabelText("Cue")).toHaveValue("After coffee");
  });
});

describe("editing a routine", () => {
  it("sends the revision it read, and on a 409 keeps the typed text and takes the new revision", async () => {
    const state = { data: list([routine({ revision: 2 })]) };
    let attempts = 0;
    server(state, (call) => {
      attempts += 1;
      if (attempts === 1) {
        // Someone else changed it first.
        state.data = list([routine({ revision: 3, name: "Changed elsewhere" })]);
        return reply(409, { error: "This routine changed somewhere else. Reload it and try again.", code: "stale" });
      }
      return reply(200, routine({ revision: 4 }));
    });
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });

    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    type("Routine name", "My edit");
    click("Save routine");

    expect(await screen.findByText(/changed somewhere else/)).toBeInTheDocument();
    expect(screen.getByLabelText("Routine name")).toHaveValue("My edit");
    expect(writes()[0]).toMatchObject({ url: `/api/routines/${id(10)}`, method: "PUT", body: { revision: 2, name: "My edit" } });

    // The next save carries the revision that is current now.
    await waitFor(() => expect(calls.filter((c) => c.method === "GET").length).toBeGreaterThan(1));
    click("Save routine");
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1].body).toMatchObject({ revision: 3, name: "My edit" });
  });
});

describe("pausing and resuming", () => {
  it("pauses with the revision, and a paused routine has no practice button", async () => {
    const state = { data: list([routine({ revision: 2 })]) };
    server(state, () => {
      state.data = list([routine({ revision: 3, status: "paused" })]);
      return reply(200, routine({ revision: 3, status: "paused" }));
    });
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });
    expect(screen.getByRole("button", { name: /Record practice/ })).toBeInTheDocument();

    click(/Pause/);
    expect(await screen.findByRole("heading", { name: "Paused" })).toBeInTheDocument();
    expect(writes()).toEqual([
      { url: `/api/routines/${id(10)}/status`, method: "POST", body: { revision: 2, status: "paused" } },
    ]);
    expect(screen.queryByRole("button", { name: /Record practice/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Morning writing" })).toBeInTheDocument(); // still listed
    expect(screen.getByRole("button", { name: /Resume/ })).toBeInTheDocument();
  });

  it("shows the error and reloads on a stale pause", async () => {
    const state = { data: list([routine()]) };
    server(state, () => reply(409, { error: "This routine changed somewhere else. Reload it and try again.", code: "stale" }));
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });
    click(/Pause/);
    expect(await screen.findByText(/changed somewhere else/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Morning writing" })).toBeInTheDocument();
  });
});

describe("recording practice", () => {
  async function open() {
    server({ data: list([routine()]) });
    render(<RoutinesScreen />);
    await screen.findByRole("heading", { name: "Morning writing" });
    click(/Record practice/);
    return screen.getByRole("form", { name: "Record practice for Morning writing" });
  }

  const saved = (kind: string) =>
    reply(201, {
      entry: {
        id: id(30),
        routineId: id(10),
        cycleId: CYCLE,
        questId: id(31),
        subquestId: id(20),
        practiceKind: kind,
        actualMinutes: null,
        occurredAt: "2026-12-20T12:00:00.000Z",
        body: "One analogy",
      },
    });

  it("records a minimum version as a minimum, with no actual minutes it was not given", async () => {
    const form = await open();
    handler = (call) => (call.method === "POST" ? saved("minimum") : reply(200, list([routine()])));
    fireEvent.click(within(form).getByLabelText(/Minimum version: Write one analogy/));
    fireEvent.change(within(form).getByLabelText("Notes (optional)"), { target: { value: "One analogy about caches" } });
    click("Save practice");

    expect(await screen.findByText("Minimum version recorded.")).toBeInTheDocument();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      url: `/api/routines/${id(10)}/practice`,
      method: "POST",
      body: { kind: "minimum", actualMinutes: null, notes: "One analogy about caches" },
    });
    expect(writes()[0].body.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("sends the actual minutes when typed, and says nothing about the planned ones", async () => {
    const form = await open();
    handler = (call) => (call.method === "POST" ? saved("full") : reply(200, list([routine()])));
    fireEvent.change(within(form).getByLabelText("Actual minutes (optional)"), { target: { value: "17" } });
    click("Save practice");
    expect(await screen.findByText("Full session recorded.")).toBeInTheDocument();
    expect(writes()[0].body).toMatchObject({ kind: "full", actualMinutes: 17 });
  });

  it("refuses zero actual minutes under the field, and sends nothing", async () => {
    const form = await open();
    fireEvent.change(within(form).getByLabelText("Actual minutes (optional)"), { target: { value: "0" } });
    click("Save practice");
    expect(await screen.findByText("Enter a whole number of minutes from 1 to 1440.")).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it("keeps the notes after a failure and retries with the same request id", async () => {
    const form = await open();
    handler = (call) =>
      call.method === "POST"
        ? reply(500, { error: "Something went wrong", code: "server_error" })
        : reply(200, list([routine()]));
    fireEvent.change(within(form).getByLabelText("Notes (optional)"), { target: { value: "Keep these words" } });
    click("Save practice");

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(within(form).getByLabelText("Notes (optional)")).toHaveValue("Keep these words");

    handler = (call) => (call.method === "POST" ? saved("full") : reply(200, list([routine()])));
    click("Save practice");
    expect(await screen.findByText("Full session recorded.")).toBeInTheDocument();
    expect(writes()).toHaveLength(2);
    expect(writes()[1].body.clientRequestId).toBe(writes()[0].body.clientRequestId);
  });

  it("closes without sending anything when cancelled", async () => {
    await open();
    click("Cancel");
    expect(screen.queryByRole("form", { name: "Record practice for Morning writing" })).toBeNull();
    expect(writes()).toEqual([]);
  });
});
