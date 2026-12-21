// The cycle route handlers, with the session and Supabase mocked. What is under
// test is each handler's own work: sign-in, validation, the status for each
// database error, and what is sent to the database. The functions run against a
// real database in tests/db/cycles.test.ts.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as start } from "@/app/api/cycles/route";
import { GET as getCurrent } from "@/app/api/cycles/current/route";
import { createClient } from "@/libs/supabase/server";
import { plannedMinutes, startCycleSchema } from "@/libs/cycles/schema";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [P, S, CYCLE] = [id(1), id(2), id(3)];

type DbError = { code: string; message: string } | null;

const cycle = {
  cycle: { id: CYCLE, status: "current", reviewDate: "2027-02-28" },
  original: { commitments: [] as unknown[] },
  current: { commitments: [] as unknown[] },
  revisionNo: 0,
  reviewReady: false,
};

type Item = {
  role: string;
  subquestId: string;
  outcomes: string[];
  allocationMinutes: number;
  routineMinutes?: number;
  title?: string;
};
type Body = {
  cadence: string;
  startDate: string;
  timezone: string;
  availableMinutes: number;
  commitments: Item[];
  acknowledgeOverCapacity: boolean;
  expectedCurrentCycleId: string | null;
  [key: string]: unknown;
};

const body = (over: Record<string, unknown> = {}): Body => ({
  cadence: "month",
  startDate: "2027-01-31",
  timezone: "America/New_York",
  availableMinutes: 600,
  commitments: [
    { role: "primary", subquestId: P, outcomes: ["Ship it"], allocationMinutes: 300, routineMinutes: 60 },
    { role: "secondary", subquestId: S, outcomes: ["Draft"], allocationMinutes: 120, routineMinutes: 0 },
  ],
  acknowledgeOverCapacity: false,
  expectedCurrentCycleId: null,
  ...over,
});

let rpc: ReturnType<typeof vi.fn>;
let rpcResults: Record<string, { data: unknown; error: DbError }>;

function signedIn(userId: string | null, authError: { name: string; status?: number } | null = null) {
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: authError }),
    },
    rpc,
  } as never);
}

const post = (payload: unknown) =>
  new NextRequest("http://localhost/api/cycles", {
    method: "POST",
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });

beforeEach(() => {
  rpcResults = {};
  rpc = vi.fn(async (fn: string) => rpcResults[fn] ?? { data: cycle, error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
  signedIn("user-a");
});

describe("GET /api/cycles/current", () => {
  it("returns the signed-in user's current cycle", async () => {
    const res = await getCurrent();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(cycle);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(rpc).toHaveBeenCalledWith("get_current_cycle");
  });

  it("is 401 when signed out, and asks the database nothing", async () => {
    signedIn(null);
    const res = await getCurrent();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "unauthorized" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 500, not 401, when sign-in cannot be checked", async () => {
    signedIn(null, { name: "AuthRetryableFetchError", status: 0 });
    expect((await getCurrent()).status).toBe(500);
  });
});

describe("POST /api/cycles", () => {
  it("starts a cycle: 201, with the arguments the database function expects", async () => {
    const res = await start(post(body()));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(cycle);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("start_cycle", {
      p_cadence: "month",
      p_start_date: "2027-01-31",
      p_timezone: "America/New_York",
      p_available_minutes: 600,
      p_commitments: body().commitments,
      p_acknowledge: false,
      p_expected_current_cycle_id: null,
      p_replace_reason: null,
    });
  });

  it("passes a replace reason, trimmed, with the expected cycle", async () => {
    await start(post(body({ expectedCurrentCycleId: CYCLE, replaceReason: "  New job  " })));
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_expected_current_cycle_id: CYCLE,
      p_replace_reason: "New job",
    });
  });

  it("starts with no secondary", async () => {
    const payload = body();
    payload.commitments = payload.commitments.slice(0, 1);
    const res = await start(post(payload));
    expect(res.status).toBe(201);
    expect(rpc.mock.calls[0][1].p_commitments).toHaveLength(1);
  });

  it("never sends a user id or a title: only what the contract allows", async () => {
    const payload = body({ userId: "someone-else", owner_id: "someone-else" });
    payload.commitments[0].title = "Injected title";
    const res = await start(post(payload));
    expect(res.status).toBe(201);
    const args = JSON.stringify(rpc.mock.calls[0]);
    expect(args).not.toContain("someone-else");
    expect(args).not.toContain("Injected title");
  });

  it("is 401 when signed out, and calls nothing", async () => {
    signedIn(null);
    const res = await start(post(body()));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "unauthorized" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 500, not 401, when sign-in cannot be checked", async () => {
    signedIn(null, { name: "AuthRetryableFetchError", status: 0 });
    expect((await start(post(body()))).status).toBe(500);
  });

  it("is 400 for a body that is not JSON", async () => {
    const res = await start(post("{nope"));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
  });

  const commitment = (over: Record<string, unknown>) => ({
    commitments: [{ ...body().commitments[0], ...over }],
  });
  const twoPrimaries = {
    commitments: [body().commitments[0], { ...body().commitments[0], subquestId: S }],
  };

  it.each([
    ["an unknown cadence", { cadence: "week" }, "cadence"],
    ["an impossible start date", { startDate: "2027-02-30" }, "startDate"],
    ["a date with a time", { startDate: "2027-01-31T10:00:00Z" }, "startDate"],
    ["fractional available minutes", { availableMinutes: 90.5 }, "availableMinutes"],
    ["zero available minutes", { availableMinutes: 0 }, "availableMinutes"],
    ["a missing expected cycle field", { expectedCurrentCycleId: undefined }, "expectedCurrentCycleId"],
    ["an expected id that is not a uuid", { expectedCurrentCycleId: "nope" }, "expectedCurrentCycleId"],
    ["no commitments", { commitments: [] }, "commitments"],
    ["no primary", { commitments: [body().commitments[1]] }, "commitments"],
    ["two primaries", twoPrimaries, "commitments"],
    [
      "the same project twice",
      { commitments: [body().commitments[0], { ...body().commitments[1], subquestId: P }] },
      "commitments",
    ],
    ["no outcomes", commitment({ outcomes: [] }), "commitments.0.outcomes"],
    ["four outcomes", commitment({ outcomes: ["a", "b", "c", "d"] }), "commitments.0.outcomes"],
    ["a blank outcome", commitment({ outcomes: ["   "] }), "commitments.0.outcomes.0"],
    ["an outcome over 500 characters", commitment({ outcomes: ["x".repeat(501)] }), "commitments.0.outcomes.0"],
    ["zero allocation", commitment({ allocationMinutes: 0 }), "commitments.0.allocationMinutes"],
    ["a fractional allocation", commitment({ allocationMinutes: 10.5 }), "commitments.0.allocationMinutes"],
    ["negative routine minutes", commitment({ routineMinutes: -5 }), "commitments.0.routineMinutes"],
    [
      "routine minutes above the allocation",
      commitment({ allocationMinutes: 60, routineMinutes: 61 }),
      "commitments.0.routineMinutes",
    ],
    ["a subquest id that is not a uuid", commitment({ subquestId: "nope" }), "commitments.0.subquestId"],
    ["a reason over 500 characters", { replaceReason: "x".repeat(501) }, "replaceReason"],
  ])("is 400 for %s, and calls nothing", async (_name, over, field) => {
    const res = await start(post(body(over)));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json).toMatchObject({ code: "invalid_input" });
    expect(Object.keys(json.fieldErrors)).toContain(field);
    expect(rpc).not.toHaveBeenCalled();
  });

  describe("database errors", () => {
    it.each([
      ["not found", "QW404", 404, "not_found"],
      ["a stale cycle", "QW002", 409, "stale_state"],
      ["a project that lost its role", "QW003", 409, "stale_state"],
      ["a concurrent start that won", "23505", 409, "stale_state"],
      ["over capacity, not acknowledged", "QW004", 409, "capacity_exceeded"],
      ["invalid input the schema missed", "QW400", 400, "invalid_input"],
      ["a check violation", "23514", 400, "invalid_input"],
    ])("maps %s to %i", async (_name, sqlstate, status, code) => {
      rpcResults.start_cycle = { data: null, error: { code: sqlstate, message: "secret outcome text" } };
      const res = await start(post(body()));
      expect(res.status).toBe(status);
      const json = await res.json();
      expect(json.code).toBe(code);
      // The database's own message is never passed on.
      expect(JSON.stringify(json)).not.toContain("secret outcome text");
    });

    it("is 500 for anything else, without logging the message or input", async () => {
      rpcResults.start_cycle = { data: null, error: { code: "XX000", message: "secret outcome text" } };
      const payload = body();
      payload.commitments[0].outcomes = ["private outcome words"];
      const res = await start(post(payload));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Something went wrong", code: "server_error" });
      const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
      expect(logged).not.toContain("secret outcome text");
      expect(logged).not.toContain("private outcome words");
    });
  });
});

describe("totals", () => {
  it("count each allocation once: routine minutes are part of it", () => {
    const parsed = startCycleSchema.parse(body());
    expect(plannedMinutes(parsed.commitments)).toBe(420);
  });

  it("accept a plan with no secondary", () => {
    const payload = body();
    payload.commitments = payload.commitments.slice(0, 1);
    const parsed = startCycleSchema.parse(payload);
    expect(plannedMinutes(parsed.commitments)).toBe(300);
  });

  it("default routine minutes to zero and trim outcomes", () => {
    const payload = body();
    delete payload.commitments[0].routineMinutes;
    payload.commitments[0].outcomes = ["  Ship it  "];
    const parsed = startCycleSchema.parse(payload);
    expect(parsed.commitments[0]).toMatchObject({ routineMinutes: 0, outcomes: ["Ship it"] });
  });
});
