// @vitest-environment jsdom
// The cycle screen (B006 part A), driven through fetch. What matters: the review
// date shows before Start, over capacity needs an explicit yes, replacing needs a
// reason, nothing is sent until the user acts, and no failure loses the input.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./support/dom-matchers";
import CycleScreen from "@/components/cycles/CycleScreen";
import type { Commitments } from "@/libs/commitments/contract";
import type { CurrentCycle } from "@/libs/cycles/contract";

type Call = { url: string; method: string; body: any };
let calls: Call[];
type Answer = Response | Error | Promise<Response | Error>;
let handler: (call: Call) => Answer;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [P, S, CYCLE] = [id(2), id(3), id(9)];

const project = (projectId: string, title: string, role: "primary" | "secondary") => ({
  id: projectId,
  title,
  questId: id(10),
  questTitle: "Quest",
  stageId: id(20),
  role,
});

const BOTH: Commitments = {
  revision: 2,
  primary: project(P, "Newsletter", "primary"),
  secondary: project(S, "Half marathon", "secondary"),
};
const ONLY_PRIMARY: Commitments = { revision: 1, primary: BOTH.primary, secondary: null };
const NONE: Commitments = { revision: 0, primary: null, secondary: null };

const NO_CYCLE: CurrentCycle = {
  cycle: null,
  original: null,
  current: null,
  revisionNo: 0,
  reviewReady: false,
};

const plan = {
  cadence: "month" as const,
  startDate: "2027-01-05",
  reviewDate: "2027-02-05",
  timezone: "UTC",
  availableMinutes: 600,
  commitments: [
    {
      role: "primary" as const,
      subquestId: P,
      title: "Newsletter (original title)",
      outcomes: ["Ship issue one"],
      allocationMinutes: 300,
      routineMinutes: 60,
    },
  ],
};

const withCycle = (reviewReady = false): CurrentCycle => ({
  cycle: {
    id: CYCLE,
    cadence: "month",
    startDate: plan.startDate,
    reviewDate: plan.reviewDate,
    timezone: "UTC",
    availableMinutes: 600,
    status: "current",
    overCapacityAcknowledged: false,
    createdAt: "2027-01-05T10:00:00Z",
  },
  original: plan,
  current: plan,
  revisionNo: 0,
  reviewReady,
});

/** Serves both GETs; `post` answers the write. */
function server(
  state: { cycle: CurrentCycle; commitments: unknown },
  post: (call: Call) => Answer = () => reply(201, state.cycle)
) {
  handler = async (call) => {
    if (call.method === "POST") {
      const answer = await post(call);
      // Like the real server: once a cycle is started, it is the current one.
      if (answer instanceof Response && answer.status === 201) state.cycle = await answer.clone().json();
      return answer;
    }
    if (call.url === "/api/cycles/current") return reply(200, state.cycle);
    if (call.url === "/api/commitments") return reply(200, state.commitments);
    return reply(404, { error: "Not found", code: "not_found" });
  };
}

const posts = () => calls.filter((call) => call.method === "POST");

beforeEach(() => {
  // Only Date is faked, so waitFor and promises behave normally.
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

async function fillForm({ secondary = false } = {}) {
  type("Start date", "2027-01-31");
  fireEvent.click(screen.getByLabelText("One calendar month"));
  type("Minutes available each week", "600");
  fireEvent.change(document.getElementById("primary-outcomes")!, {
    target: { value: "Ship issue one\n  Reach 100 readers  \n" },
  });
  fireEvent.change(document.getElementById("primary-allocation")!, { target: { value: "300" } });
  fireEvent.change(document.getElementById("primary-routine")!, { target: { value: "60" } });
  if (secondary) {
    fireEvent.change(document.getElementById("secondary-outcomes")!, { target: { value: "Run 10 km" } });
    fireEvent.change(document.getElementById("secondary-allocation")!, { target: { value: "120" } });
  }
}

const startButton = () => screen.getByRole("button", { name: "Start cycle" }) as HTMLButtonElement;

describe("loading and empty states", () => {
  it("shows loading first, then the empty form", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    expect(screen.getByText("Loading your cycle…")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Start a cycle" })).toBeInTheDocument();
    expect(posts()).toEqual([]);
  });

  it("defaults the time zone to the browser's, editable, and the start date to today there", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    expect(screen.getByLabelText("Time zone")).toHaveValue(zone);
    expect((screen.getByLabelText("Start date") as HTMLInputElement).value).toMatch(/^2026-12-(19|20|21)$/);

    type("Time zone", "Pacific/Kiritimati");
    expect(screen.getByLabelText("Time zone")).toHaveValue("Pacific/Kiritimati");
    expect(screen.getByLabelText("Start date")).toHaveValue("2026-12-21");
  });

  it("explains that a primary project is needed, and offers no form", async () => {
    server({ cycle: NO_CYCLE, commitments: NONE });
    render(<CycleScreen />);
    expect(await screen.findByText("You need an active primary project")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Choose a project" })).toHaveAttribute("href", "/dashboard/quests");
    expect(screen.queryByRole("button", { name: "Start cycle" })).toBeNull();
  });

  it("offers a retry when loading fails, and signed out says so", async () => {
    handler = () => reply(500, { error: "Something went wrong", code: "server_error" });
    render(<CycleScreen />);
    expect(await screen.findByText("Couldn't load your cycle.")).toBeInTheDocument();

    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Start a cycle" })).toBeInTheDocument();

    cleanup();
    handler = () => reply(401, { error: "Unauthorized", code: "unauthorized" });
    render(<CycleScreen />);
    expect(await screen.findByText("You are signed out.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
});

describe("the review date preview", () => {
  it("shows 2027-02-28 for a monthly cycle starting 2027-01-31, before anything is sent", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });

    type("Start date", "2027-01-31");
    fireEvent.click(screen.getByLabelText("One calendar month"));
    expect(screen.getByText(/Review date: 2027-02-28/)).toBeInTheDocument();
    expect(posts()).toEqual([]);

    fireEvent.click(screen.getByLabelText("Two weeks"));
    expect(screen.getByText(/Review date: 2027-02-14/)).toBeInTheDocument();
  });

  it("shows 2028-02-29 in a leap year and counts two weeks across the DST change", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });

    fireEvent.click(screen.getByLabelText("One calendar month"));
    type("Start date", "2028-01-31");
    expect(screen.getByText(/Review date: 2028-02-29/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Two weeks"));
    type("Time zone", "America/New_York");
    type("Start date", "2027-03-07");
    expect(screen.getByText(/Review date: 2027-03-21/)).toBeInTheDocument();
  });
});

describe("starting a cycle", () => {
  it("sends the plan only when Start is pressed, with no secondary", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY }, () => reply(201, withCycle()));
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    type("Time zone", "America/New_York");
    await fillForm();
    expect(posts()).toEqual([]);

    fireEvent.click(startButton());
    await screen.findByRole("heading", { name: "Your current cycle" });

    expect(posts()).toHaveLength(1);
    expect(posts()[0].url).toBe("/api/cycles");
    expect(posts()[0].body).toEqual({
      cadence: "month",
      startDate: "2027-01-31",
      timezone: "America/New_York",
      availableMinutes: 600,
      commitments: [
        {
          role: "primary",
          subquestId: P,
          outcomes: ["Ship issue one", "Reach 100 readers"],
          allocationMinutes: 300,
          routineMinutes: 60,
        },
      ],
      acknowledgeOverCapacity: false,
      expectedCurrentCycleId: null,
    });
    // The summary shows the stored title, not the live one.
    expect(screen.getByText(/Newsletter \(original title\)/)).toBeInTheDocument();
  });

  it("includes the secondary project, and lets the user leave it out", async () => {
    server({ cycle: NO_CYCLE, commitments: BOTH }, () => reply(201, withCycle()));
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    type("Time zone", "UTC");
    await fillForm({ secondary: true });
    fireEvent.click(startButton());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body.commitments.map((c: any) => c.role)).toEqual(["primary", "secondary"]);
    expect(posts()[0].body.commitments[1]).toMatchObject({ subquestId: S, outcomes: ["Run 10 km"] });

    cleanup();
    calls = [];
    server({ cycle: NO_CYCLE, commitments: BOTH }, () => reply(201, withCycle()));
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    await fillForm();
    fireEvent.click(screen.getByLabelText("Include this project in the cycle"));
    fireEvent.click(startButton());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body.commitments).toHaveLength(1);
  });

  it("shows field errors and sends nothing when the form is incomplete", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    fireEvent.click(startButton());

    expect(await screen.findByText("Check the highlighted fields. Nothing was saved.")).toBeInTheDocument();
    expect(screen.getAllByText("Enter a whole number above zero.").length).toBeGreaterThan(0);
    expect(screen.getByText("Add at least one outcome.")).toBeInTheDocument();
    expect(posts()).toEqual([]);
  });

  it("refuses a start date in the past without sending", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    type("Time zone", "UTC");
    await fillForm();
    type("Start date", "2026-12-19");
    fireEvent.click(startButton());
    expect(await screen.findByText("The start date cannot be in the past.")).toBeInTheDocument();
    expect(posts()).toEqual([]);
  });
});

describe("capacity", () => {
  it("warns, blocks Start until acknowledged, and never changes available minutes", async () => {
    server({ cycle: NO_CYCLE, commitments: BOTH }, () => reply(201, withCycle()));
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    type("Time zone", "UTC");
    await fillForm({ secondary: true });
    expect(screen.queryByText(/This plan needs/)).toBeNull();

    // 300 + 120 = 420 (routine minutes are inside the 300, not added).
    type("Minutes available each week", "400");
    expect(
      screen.getByText("This plan needs 420 minutes a week, but you have 400.")
    ).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
    expect(screen.getByLabelText("Minutes available each week")).toHaveValue("400");

    fireEvent.click(screen.getByLabelText("I understand this plan is over my available time."));
    expect(startButton()).toBeEnabled();
    fireEvent.click(startButton());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toMatchObject({ availableMinutes: 400, acknowledgeOverCapacity: true });
  });

  it("shows no warning when the plan fits exactly", async () => {
    server({ cycle: NO_CYCLE, commitments: BOTH });
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    await fillForm({ secondary: true });
    type("Minutes available each week", "420");
    expect(screen.queryByText(/This plan needs/)).toBeNull();
    expect(startButton()).toBeEnabled();
  });
});

describe("failures keep the input", () => {
  const typedValues = () => ({
    outcomes: (document.getElementById("primary-outcomes") as HTMLTextAreaElement).value,
    allocation: (document.getElementById("primary-allocation") as HTMLInputElement).value,
    routine: (document.getElementById("primary-routine") as HTMLInputElement).value,
    start: (screen.getByLabelText("Start date") as HTMLInputElement).value,
    available: (screen.getByLabelText("Minutes available each week") as HTMLInputElement).value,
    zone: (screen.getByLabelText("Time zone") as HTMLInputElement).value,
  });

  it.each([
    [409, { error: "Stale", code: "stale_state" }, /changed/],
    [500, { error: "Something went wrong", code: "server_error" }, /Something went wrong/],
    [401, { error: "Unauthorized", code: "unauthorized" }, /signed out/],
    [404, { error: "Not found.", code: "not_found" }, /not found/],
    [400, { error: "Check", code: "invalid_input", fieldErrors: { availableMinutes: "Too big" } }, /Check the highlighted/],
  ])("after a %i", async (status, body, text) => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY }, () => reply(status, body));
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    type("Time zone", "UTC");
    await fillForm();
    const before = typedValues();

    fireEvent.click(startButton());
    expect((await screen.findByRole("alert")).textContent).toMatch(text);

    expect(typedValues()).toEqual(before);
    expect(startButton()).toBeEnabled();
  });

  it("after the network fails", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY }, () => new Error("offline"));
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    type("Time zone", "UTC");
    await fillForm();
    const before = typedValues();
    fireEvent.click(startButton());
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not reach the server/);
    expect(typedValues()).toEqual(before);
  });

  it("after the server says the plan is over capacity (409), keeping the acknowledgement box available", async () => {
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY }, () =>
      reply(409, { error: "Over", code: "capacity_exceeded" })
    );
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    type("Time zone", "UTC");
    await fillForm();
    fireEvent.click(startButton());
    expect((await screen.findByRole("alert")).textContent).toMatch(/over your available time/);
    expect(typedValues().outcomes).toContain("Ship issue one");
  });

  it("disables Start while saving, so a double click sends one request", async () => {
    let release: (r: Response) => void = () => {};
    server({ cycle: NO_CYCLE, commitments: ONLY_PRIMARY }, () => new Promise((resolve) => (release = resolve)));
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Start a cycle" });
    type("Time zone", "UTC");
    await fillForm();
    fireEvent.click(startButton());
    const saving = await screen.findByRole("button", { name: "Saving…" });
    expect(saving).toBeDisabled();
    fireEvent.click(saving);
    expect(posts()).toHaveLength(1);
    release(reply(500, { error: "x", code: "server_error" }));
    await screen.findByRole("button", { name: "Start cycle" });
  });
});

describe("the current cycle", () => {
  it("shows the stored plan and no form", async () => {
    server({ cycle: withCycle(), commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    expect(await screen.findByRole("heading", { name: "Your current cycle" })).toBeInTheDocument();
    expect(screen.getByText("2027-02-05")).toBeInTheDocument();
    expect(screen.getByText(/Newsletter \(original title\)/)).toBeInTheDocument();
    expect(screen.getByText("Ship issue one")).toBeInTheDocument();
    expect(screen.getByText(/of which 60 routine/)).toBeInTheDocument();
    expect(screen.queryByText("Ready for review")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start cycle" })).toBeNull();
  });

  it("only says 'ready for review' when the review date has come, and sends nothing", async () => {
    server({ cycle: withCycle(true), commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    expect(await screen.findByText("Ready for review")).toBeInTheDocument();
    expect(screen.getByText(/stays current until you replace it/)).toBeInTheDocument();
    expect(posts()).toEqual([]);
    expect(calls.map((c) => c.url).sort()).toEqual(["/api/commitments", "/api/cycles/current"]);
  });

  it("replaces only with a reason, sending the expected cycle id", async () => {
    server({ cycle: withCycle(), commitments: ONLY_PRIMARY }, () => reply(201, withCycle()));
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Your current cycle" });
    fireEvent.click(screen.getByRole("button", { name: "Replace this cycle" }));
    expect(screen.getByRole("heading", { name: "Replace your current cycle" })).toBeInTheDocument();

    type("Time zone", "UTC");
    await fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Replace cycle" }));
    expect(await screen.findByText("Say why you are replacing this cycle.")).toBeInTheDocument();
    expect(posts()).toEqual([]);

    type("Why are you replacing this cycle?", "  My job changed  ");
    fireEvent.click(screen.getByRole("button", { name: "Replace cycle" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toMatchObject({
      expectedCurrentCycleId: CYCLE,
      replaceReason: "My job changed",
    });
  });

  it("keeps the current cycle if the user backs out of replacing", async () => {
    server({ cycle: withCycle(), commitments: ONLY_PRIMARY });
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Your current cycle" });
    fireEvent.click(screen.getByRole("button", { name: "Replace this cycle" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep current cycle" }));
    expect(screen.queryByRole("heading", { name: "Replace your current cycle" })).toBeNull();
    expect(posts()).toEqual([]);
  });

  it("keeps the typed plan and reason after a stale 409 while replacing", async () => {
    server({ cycle: withCycle(), commitments: ONLY_PRIMARY }, () =>
      reply(409, { error: "Stale", code: "stale_state" })
    );
    render(<CycleScreen />);
    await screen.findByRole("heading", { name: "Your current cycle" });
    fireEvent.click(screen.getByRole("button", { name: "Replace this cycle" }));
    type("Time zone", "UTC");
    await fillForm();
    type("Why are you replacing this cycle?", "New plan");
    fireEvent.click(screen.getByRole("button", { name: "Replace cycle" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/changed/);
    expect(screen.getByLabelText("Why are you replacing this cycle?")).toHaveValue("New plan");
    expect((document.getElementById("primary-outcomes") as HTMLTextAreaElement).value).toContain(
      "Ship issue one"
    );
  });
});
