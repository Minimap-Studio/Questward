// The routine route handlers, with the session and Supabase mocked. What is under
// test is each handler's own work: sign-in, validation, the status for each
// database error, and what is sent to the database. The functions run against a
// real database in tests/db/routines.test.ts.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as list, POST as create } from "@/app/api/routines/route";
import { PUT as update } from "@/app/api/routines/[routineId]/route";
import { POST as setStatus } from "@/app/api/routines/[routineId]/status/route";
import { POST as practice } from "@/app/api/routines/[routineId]/practice/route";
import { createClient } from "@/libs/supabase/server";
import { budgetWarning, createRoutineSchema, describeFrequency, weeklyMinutes } from "@/libs/routines/schema";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [COMMITMENT, ROUTINE, REQUEST] = [id(1), id(2), id(3)];

type DbError = { code: string; message: string } | null;

const routine = {
  id: ROUTINE,
  name: "Morning writing",
  weekdays: [1, 3, 5],
  sessionMinutes: 20,
  weeklyMinutes: 60,
  status: "active",
  revision: 1,
};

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

const json = (url: string, method: string, payload: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });

const routineBody = (over: Record<string, unknown> = {}) => ({
  commitmentId: COMMITMENT,
  name: "Morning writing",
  cue: "After coffee",
  weekdays: [5, 1, 3, 3],
  sessionMinutes: 20,
  minimumVersion: "Write one analogy",
  ...over,
});

const practiceBody = (over: Record<string, unknown> = {}) => ({
  clientRequestId: REQUEST,
  kind: "minimum",
  occurredAt: new Date().toISOString(),
  notes: "  One analogy  ",
  ...over,
});

const ctx = (routineId: string) => ({ params: Promise.resolve({ routineId }) });

beforeEach(() => {
  rpcResults = {};
  rpc = vi.fn(async (fn: string) => rpcResults[fn] ?? { data: routine, error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
  signedIn("user-a");
});

const dbError = (fn: string, code: string) => {
  rpcResults[fn] = { data: null, error: { code, message: "A user's secret text" } };
};

describe("planning helpers", () => {
  it("counts three mornings at 20 minutes as 60 planned weekly minutes", () => {
    expect(weeklyMinutes([1, 3, 5], 20)).toBe(60);
    expect(weeklyMinutes([1, 1, 3], 20)).toBe(40);
    expect(describeFrequency([1, 3, 5], 20)).toBe("3 days a week × 20 minutes = 60 minutes a week");
    expect(describeFrequency([2], 15)).toBe("1 day a week × 15 minutes = 15 minutes a week");
  });

  it("warns only when the routines plan more than the cycle set aside", () => {
    expect(budgetWarning(60, 60)).toBeNull();
    expect(budgetWarning(0, 0)).toBeNull();
    expect(budgetWarning(90, 60)).toBe("Your routines need 90 minutes a week; your plan set aside 60.");
    expect(budgetWarning(15, 0)).toBe("Your routines need 15 minutes a week; your plan set aside 0.");
  });
});

describe("GET /api/routines", () => {
  it("returns the routines of the current cycle", async () => {
    rpcResults.list_routines = { data: { cycle: null, commitments: [] }, error: null };
    const res = await list(new NextRequest("http://localhost/api/routines"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cycle: null, commitments: [] });
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(rpc).toHaveBeenCalledWith("list_routines", { p_cycle_id: null });
  });

  it("reads one earlier cycle when asked, and a malformed id is 404", async () => {
    await list(new NextRequest(`http://localhost/api/routines?cycleId=${id(9)}`));
    expect(rpc).toHaveBeenCalledWith("list_routines", { p_cycle_id: id(9) });

    rpc.mockClear();
    const res = await list(new NextRequest("http://localhost/api/routines?cycleId=nope"));
    expect(res.status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 404 for another user's cycle, the same as a missing one", async () => {
    dbError("list_routines", "QW404");
    const res = await list(new NextRequest(`http://localhost/api/routines?cycleId=${id(9)}`));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "not_found" });
  });

  it("is 401 when signed out, and asks the database nothing", async () => {
    signedIn(null);
    const res = await list(new NextRequest("http://localhost/api/routines"));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "unauthorized" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 500, not 401, when sign-in cannot be checked", async () => {
    signedIn(null, { name: "AuthRetryableFetchError", status: 0 });
    expect((await list(new NextRequest("http://localhost/api/routines"))).status).toBe(500);
  });
});

describe("POST /api/routines", () => {
  it("creates a routine: 201, weekdays sorted and without repeats", async () => {
    const res = await create(json("/api/routines", "POST", routineBody()));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(routine);
    expect(rpc).toHaveBeenCalledWith("create_routine", {
      p_commitment_id: COMMITMENT,
      p_name: "Morning writing",
      p_cue: "After coffee",
      p_weekdays: [1, 3, 5],
      p_session_minutes: 20,
      p_minimum_version: "Write one analogy",
      p_start_time: null,
      p_timezone: null,
    });
  });

  it("passes an optional start time with its time zone", async () => {
    await create(json("/api/routines", "POST", routineBody({ startTime: "07:30", timezone: "America/New_York" })));
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_start_time: "07:30", p_timezone: "America/New_York" });
  });

  it("never sends a user id: only what the contract allows", async () => {
    const res = await create(json("/api/routines", "POST", routineBody({ userId: "someone-else", owner_id: "someone-else" })));
    expect(res.status).toBe(201);
    expect(JSON.stringify(rpc.mock.calls[0])).not.toContain("someone-else");
  });

  it.each([
    ["zero session minutes", { sessionMinutes: 0 }, "sessionMinutes"],
    ["negative session minutes", { sessionMinutes: -10 }, "sessionMinutes"],
    ["fractional session minutes", { sessionMinutes: 12.5 }, "sessionMinutes"],
    ["more than a day", { sessionMinutes: 1441 }, "sessionMinutes"],
    ["no weekdays", { weekdays: [] }, "weekdays"],
    ["a weekday of 8", { weekdays: [1, 8] }, "weekdays.1"],
    ["a blank name", { name: "   " }, "name"],
    ["a blank cue", { cue: "" }, "cue"],
    ["a blank minimum version", { minimumVersion: " " }, "minimumVersion"],
    ["a name over 120 characters", { name: "x".repeat(121) }, "name"],
    ["a start time without a zone", { startTime: "07:30" }, "timezone"],
    ["a zone without a start time", { timezone: "UTC" }, "startTime"],
    ["a start time that is not a time", { startTime: "7am", timezone: "UTC" }, "startTime"],
    ["a commitment id that is not an id", { commitmentId: "nope" }, "commitmentId"],
  ])("is 400 with a message under the field for %s", async (_label, over, field) => {
    const res = await create(json("/api/routines", "POST", routineBody(over)));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("invalid");
    expect(Object.keys(body.fieldErrors)).toContain(field);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 400 for a body that is not JSON", async () => {
    const res = await create(json("/api/routines", "POST", "{nope"));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 404 for a commitment that is missing or not the caller's", async () => {
    dbError("create_routine", "QW404");
    const res = await create(json("/api/routines", "POST", routineBody()));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found.", code: "not_found" });
  });

  it("is 409 not_active when the cycle was replaced", async () => {
    dbError("create_routine", "QW003");
    const res = await create(json("/api/routines", "POST", routineBody()));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "not_active" });
  });

  it("answers a database check failure as 400, without its message", async () => {
    dbError("create_routine", "23514");
    const res = await create(json("/api/routines", "POST", routineBody()));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });

  it("is 401 when signed out", async () => {
    signedIn(null);
    expect((await create(json("/api/routines", "POST", routineBody()))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rethrows what it does not know as a 500 with nothing from the database", async () => {
    dbError("create_routine", "XX000");
    const res = await create(json("/api/routines", "POST", routineBody()));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });
});

describe("PUT /api/routines/[routineId]", () => {
  const put = (payload: unknown, routineId = ROUTINE) =>
    update(json(`/api/routines/${routineId}`, "PUT", payload), ctx(routineId));
  const { commitmentId: _omit, ...plan } = routineBody();

  it("sends the revision the caller read", async () => {
    const res = await put({ ...plan, revision: 4 });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("update_routine", expect.objectContaining({
      p_routine_id: ROUTINE,
      p_expected_revision: 4,
      p_weekdays: [1, 3, 5],
    }));
  });

  it("is 400 without a revision, and 404 for a malformed id", async () => {
    expect((await put(plan)).status).toBe(400);
    expect((await put({ ...plan, revision: 1 }, "nope")).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 409 stale, 409 not_active, and 404", async () => {
    dbError("update_routine", "QW002");
    const stale = await put({ ...plan, revision: 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "stale" });

    dbError("update_routine", "QW003");
    expect(await (await put({ ...plan, revision: 1 })).json()).toMatchObject({ code: "not_active" });

    dbError("update_routine", "QW404");
    expect((await put({ ...plan, revision: 1 })).status).toBe(404);
  });

  it("is 401 when signed out", async () => {
    signedIn(null);
    expect((await put({ ...plan, revision: 1 })).status).toBe(401);
  });
});

describe("POST /api/routines/[routineId]/status", () => {
  const post = (payload: unknown, routineId = ROUTINE) =>
    setStatus(json(`/api/routines/${routineId}/status`, "POST", payload), ctx(routineId));

  it("pauses and resumes with the revision", async () => {
    expect((await post({ status: "paused", revision: 2 })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("set_routine_status", {
      p_routine_id: ROUTINE,
      p_expected_revision: 2,
      p_status: "paused",
    });
  });

  it("is 400 for another status, and 404 for a malformed id", async () => {
    expect((await post({ status: "deleted", revision: 1 })).status).toBe(400);
    expect((await post({ status: "paused" })).status).toBe(400);
    expect((await post({ status: "paused", revision: 1 }, "nope")).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 409 stale and 404 for another user's routine, and 401 signed out", async () => {
    dbError("set_routine_status", "QW002");
    expect((await post({ status: "paused", revision: 1 })).status).toBe(409);
    dbError("set_routine_status", "QW404");
    expect((await post({ status: "paused", revision: 1 })).status).toBe(404);
    signedIn(null);
    expect((await post({ status: "paused", revision: 1 })).status).toBe(401);
  });
});

describe("POST /api/routines/[routineId]/practice", () => {
  const post = (payload: unknown, routineId = ROUTINE) =>
    practice(json(`/api/routines/${routineId}/practice`, "POST", payload), ctx(routineId));

  const saved = (created: boolean) => ({
    data: {
      created,
      entry: {
        id: id(7),
        routine_id: ROUTINE,
        cycle_id: id(8),
        quest_id: id(9),
        subquest_id: id(10),
        practice_kind: "minimum",
        actual_minutes: null as number | null,
        occurred_at: "2026-12-20T10:00:00+00:00",
        body: "One analogy",
      },
    },
    error: null as DbError,
  });

  it("records a minimum version: 201, notes trimmed, and no actual minutes it did not have", async () => {
    rpcResults.record_practice = saved(true);
    const res = await post(practiceBody());
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      entry: {
        id: id(7),
        routineId: ROUTINE,
        cycleId: id(8),
        questId: id(9),
        subquestId: id(10),
        practiceKind: "minimum",
        actualMinutes: null,
        occurredAt: "2026-12-20T10:00:00.000Z",
        body: "One analogy",
      },
    });
    expect(rpc).toHaveBeenCalledWith("record_practice", {
      p_client_request_id: REQUEST,
      p_routine_id: ROUTINE,
      p_kind: "minimum",
      p_occurred_at: expect.any(String),
      p_actual_minutes: null,
      p_notes: "One analogy",
    });
  });

  it("sends the actual minutes when supplied, and null notes when blank", async () => {
    rpcResults.record_practice = saved(true);
    await post(practiceBody({ kind: "full", actualMinutes: 18, notes: "   " }));
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_kind: "full", p_actual_minutes: 18, p_notes: null });
  });

  it("is 200, not 201, when the request was already saved", async () => {
    rpcResults.record_practice = saved(false);
    expect((await post(practiceBody())).status).toBe(200);
  });

  it("takes the quest and project from the routine, never from the request", async () => {
    rpcResults.record_practice = saved(true);
    await post(practiceBody({ questId: id(77), subquestId: id(78), cycleId: id(79), userId: "someone-else" }));
    const args = JSON.stringify(rpc.mock.calls[0]);
    for (const leaked of [id(77), id(78), id(79), "someone-else"]) expect(args).not.toContain(leaked);
  });

  it.each([
    ["an unknown kind", { kind: "half" }, "kind"],
    ["zero actual minutes", { actualMinutes: 0 }, "actualMinutes"],
    ["negative actual minutes", { actualMinutes: -5 }, "actualMinutes"],
    ["a time in the future", { occurredAt: "2099-01-01T00:00:00Z" }, "occurredAt"],
    ["a time that is not a time", { occurredAt: "yesterday" }, "occurredAt"],
    ["notes over 2000 characters", { notes: "x".repeat(2001) }, "notes"],
    ["a request id that is not an id", { clientRequestId: "nope" }, "clientRequestId"],
  ])("is 400 with a message under the field for %s", async (_label, over, field) => {
    const res = await post(practiceBody(over));
    expect(res.status).toBe(400);
    expect(Object.keys((await res.json()).fieldErrors)).toContain(field);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 409 not_active for a paused routine, 404 for another user's, 401 signed out", async () => {
    dbError("record_practice", "QW003");
    expect(await (await post(practiceBody())).json()).toMatchObject({ code: "not_active" });
    dbError("record_practice", "QW404");
    expect((await post(practiceBody())).status).toBe(404);
    expect((await post(practiceBody(), "nope")).status).toBe(404);
    signedIn(null);
    expect((await post(practiceBody())).status).toBe(401);
  });
});

describe("createRoutineSchema", () => {
  it("accepts an empty start time and zone as none", () => {
    const parsed = createRoutineSchema.parse(routineBody({ startTime: "", timezone: "" }));
    expect(parsed).toMatchObject({ startTime: null, timezone: null, weekdays: [1, 3, 5] });
  });
});
