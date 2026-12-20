// The subquest route handlers, with the session and Supabase mocked. What is
// under test is each handler's own work: status codes, the {error, code} shape,
// ancestry checks, validation and taking the owner from the session. The
// functions behind them and row-level security run against a real database in
// tests/db/subquests.test.ts.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as list, POST as create } from "@/app/api/quests/[questId]/stages/[stageId]/subquests/route";
import { GET as show } from "@/app/api/quests/[questId]/stages/[stageId]/subquests/[subquestId]/route";
import { POST as addMilestone } from "@/app/api/quests/[questId]/stages/[stageId]/subquests/[subquestId]/milestones/route";
import { POST as completeMilestone } from "@/app/api/quests/[questId]/stages/[stageId]/subquests/[subquestId]/milestones/[milestoneId]/complete/route";
import { POST as completeSubquest } from "@/app/api/quests/[questId]/stages/[stageId]/subquests/[subquestId]/complete/route";
import { createClient } from "@/libs/supabase/server";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(1);
const B = id(2);
const QUEST = id(10);
const OTHER_QUEST = id(11);
const STAGE = id(20);
const OTHER_STAGE = id(21); // A's, in OTHER_QUEST
const B_STAGE = id(22);
const SUB = id(30);
const OTHER_SUB = id(31); // A's, in OTHER_STAGE
const B_SUB = id(32);
const M1 = id(40);
const M2 = id(41);
const OTHER_M = id(42); // in OTHER_SUB
const NEW_SUB = id(33);
const MISSING = id(99);

type Row = Record<string, unknown>;
type DbError = { code: string; message: string } | null;

let tables: Record<string, Row[]>;
let rpc: ReturnType<typeof vi.fn>;
let rpcResult: { data: unknown; error: DbError };

const subquestRow = (rowId: string, owner: string, quest: string, stage: string, extra: Row = {}) => ({
  id: rowId,
  owner_id: owner,
  quest_id: quest,
  stage_id: stage,
  title: "Newsletter pilot",
  outcome: "Three issues out",
  effort: "small",
  deadline: null as string | null,
  importance: "high",
  status: "backlog",
  active_role: null as string | null,
  created_at: "2026-12-20T10:00:00Z",
  completed_at: null as string | null,
  completion_evidence: null as string | null,
  completion_notes: null as string | null,
  ...extra,
});

const milestoneRow = (rowId: string, owner: string, subquest: string, position: number, extra: Row = {}) => ({
  id: rowId,
  owner_id: owner,
  subquest_id: subquest,
  title: `Issue ${position + 1}`,
  outcome: `Issue ${position + 1} is sent`,
  position,
  completed_at: null as string | null,
  evidence: null as string | null,
  notes: null as string | null,
  ...extra,
});

// Just enough of the query builder. It filters by `eq`, `in` and `is` so a
// handler that forgot to scope by owner or ancestry would find other rows.
function table(name: string) {
  let result = [...(tables[name] ?? [])];
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      result = result.filter((row) => row[column] === value);
      return builder;
    },
    in: (column: string, values: unknown[]) => {
      result = result.filter((row) => values.includes(row[column]));
      return builder;
    },
    is: (column: string, value: unknown) => {
      result = result.filter((row) => row[column] === value);
      return builder;
    },
    order: (column: string) => {
      result = [...result].sort((a, b) => (a[column] as number) - (b[column] as number));
      return builder;
    },
    maybeSingle: async () => ({ data: result[0] ?? null, error: null as DbError }),
    then: (resolve: (value: unknown) => unknown) =>
      resolve({ data: result, error: null as DbError }),
  };
  return builder;
}

function signedIn(userId: string | null) {
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({
        data: { user: userId ? { id: userId } : null },
        error: null as DbError,
      }),
    },
    from: (name: string) => table(name),
    rpc,
  } as never);
}

const request = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api", {
    method,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

type Ids = { questId?: string; stageId?: string; subquestId?: string; milestoneId?: string };
const params = (ids: Ids) =>
  ({
    params: Promise.resolve({
      questId: QUEST,
      stageId: STAGE,
      subquestId: SUB,
      milestoneId: M1,
      ...ids,
    }),
  }) as never;

const VALID_NEW = {
  title: "Newsletter pilot",
  intendedOutcome: "Three issues out",
  effort: "small",
  deadline: "2020-01-31",
  importance: "high",
  milestones: [
    { title: "Issue 1", outcomeStatement: "First issue is sent" },
    { title: "Issue 2", outcomeStatement: "Second issue is sent" },
    { title: "Issue 3", outcomeStatement: "Third issue is sent" },
  ],
};

const calls = {
  list: (ids: Ids = {}) => list(request("GET"), params(ids)),
  create: (body: unknown = VALID_NEW, ids: Ids = {}) => create(request("POST", body), params(ids)),
  show: (ids: Ids = {}) => show(request("GET"), params(ids)),
  addMilestone: (body: unknown = { title: "Issue 4", outcomeStatement: "Fourth" }, ids: Ids = {}) =>
    addMilestone(request("POST", body), params(ids)),
  completeMilestone: (body: unknown = {}, ids: Ids = {}) =>
    completeMilestone(request("POST", body), params(ids)),
  completeSubquest: (body: unknown = {}, ids: Ids = {}) =>
    completeSubquest(request("POST", body), params(ids)),
};

beforeEach(() => {
  rpcResult = { data: null, error: null };
  rpc = vi.fn(async () => rpcResult);
  tables = {
    quest_stages: [
      { id: STAGE, owner_id: A, quest_id: QUEST },
      { id: OTHER_STAGE, owner_id: A, quest_id: OTHER_QUEST },
      { id: B_STAGE, owner_id: B, quest_id: id(12) },
    ],
    subquests: [
      subquestRow(SUB, A, QUEST, STAGE),
      subquestRow(OTHER_SUB, A, OTHER_QUEST, OTHER_STAGE),
      subquestRow(B_SUB, B, id(12), B_STAGE),
    ],
    milestones: [
      milestoneRow(M2, A, SUB, 1),
      milestoneRow(M1, A, SUB, 0),
      milestoneRow(OTHER_M, A, OTHER_SUB, 0),
      milestoneRow(id(43), B, B_SUB, 0),
    ],
    subquest_decisions: [],
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
  signedIn(A);
});

describe("signed out", () => {
  beforeEach(() => signedIn(null));

  it.each(Object.entries(calls))("%s answers 401 with {error, code} and touches nothing", async (_name, call) => {
    const res = await call();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized", code: "unauthorized" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("not found", () => {
  const cases: [string, keyof typeof calls, Ids][] = [];
  for (const name of Object.keys(calls) as (keyof typeof calls)[]) {
    for (const key of ["questId", "stageId", "subquestId", "milestoneId"] as const) {
      const needs =
        key === "questId" || key === "stageId" ||
        (key === "subquestId" && name !== "list" && name !== "create") ||
        (key === "milestoneId" && name === "completeMilestone");
      if (needs) cases.push([`a malformed ${key} in ${name}`, name, { [key]: "not-a-uuid" }]);
    }
  }

  it.each(cases)("answers 404 for %s", async (_label, name, ids) => {
    const res = await calls[name](...((name === "list" || name === "show" ? [ids] : [undefined, ids]) as [never]));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found.", code: "not_found" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["a stage that is another user's", { stageId: B_STAGE }],
    ["a stage that does not exist", { stageId: MISSING }],
    ["a stage under the wrong quest", { stageId: OTHER_STAGE }],
    ["a quest that does not exist", { questId: MISSING }],
  ])("answers the same 404 for %s, and never calls the database functions", async (_label, ids) => {
    for (const call of [
      () => calls.list(ids),
      () => calls.create(VALID_NEW, ids),
      () => calls.show(ids),
      () => calls.addMilestone(undefined, ids),
      () => calls.completeMilestone({}, ids),
      () => calls.completeSubquest({}, ids),
    ]) {
      const res = await call();
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Not found.", code: "not_found" });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["another user's subquest", { subquestId: B_SUB }],
    ["a subquest in another stage and quest", { subquestId: OTHER_SUB }],
    ["a subquest that does not exist", { subquestId: MISSING }],
  ])("answers 404 for %s", async (_label, ids) => {
    for (const call of [
      () => calls.show(ids),
      () => calls.addMilestone(undefined, ids),
      () => calls.completeMilestone({}, ids),
      () => calls.completeSubquest({}, ids),
    ]) {
      expect((await call()).status).toBe(404);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 404 for a milestone of another subquest or one that does not exist", async () => {
    expect((await calls.completeMilestone({}, { milestoneId: OTHER_M })).status).toBe(404);
    expect((await calls.completeMilestone({}, { milestoneId: MISSING })).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 404 when the database function says not found", async () => {
    rpcResult = { data: null, error: { code: "P0002", message: "milestone_not_found" } };
    const res = await calls.completeMilestone();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found.", code: "not_found" });
  });
});

describe("invalid input", () => {
  const bad = (body: unknown, call: (b: unknown) => Promise<Response> = calls.create) => async () => {
    const res = await call(body);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json).toMatchObject({ code: "invalid", error: expect.any(String) });
    expect(rpc).not.toHaveBeenCalled();
    return json;
  };

  it.each([
    ["an unknown key", { ...VALID_NEW, surprise: 1 }],
    ["a user id", { ...VALID_NEW, userId: B }],
    ["an owner id", { ...VALID_NEW, owner_id: B }],
    ["a status", { ...VALID_NEW, status: "completed" }],
    ["a slot", { ...VALID_NEW, slot: "primary" }],
    ["an unknown key in a milestone", { ...VALID_NEW, milestones: [{ title: "a", outcomeStatement: "b", position: 5 }] }],
    ["a blank title", { ...VALID_NEW, title: "   " }],
    ["a title over 120 characters", { ...VALID_NEW, title: "x".repeat(121) }],
    ["an outcome over 2000 characters", { ...VALID_NEW, intendedOutcome: "x".repeat(2001) }],
    ["an unknown effort", { ...VALID_NEW, effort: "huge" }],
    ["an unknown importance", { ...VALID_NEW, importance: "urgent" }],
    ["an impossible deadline", { ...VALID_NEW, deadline: "2026-02-30" }],
    ["no milestones", { ...VALID_NEW, milestones: [] }],
    ["milestones left out", { ...VALID_NEW, milestones: undefined }],
    ["21 milestones", { ...VALID_NEW, milestones: Array.from({ length: 21 }, () => VALID_NEW.milestones[0]) }],
    ["a milestone without an outcome", { ...VALID_NEW, milestones: [{ title: "a" }] }],
    ["a milestone title over 120 characters", { ...VALID_NEW, milestones: [{ title: "x".repeat(121), outcomeStatement: "b" }] }],
  ])("create rejects %s", async (_label, body) => {
    await bad(body)();
  });

  it("create names the field of each problem", async () => {
    const json = await bad({ ...VALID_NEW, title: "", milestones: [{ title: "a", outcomeStatement: "" }] })();
    expect(Object.keys(json.fieldErrors).sort()).toEqual(["milestones.0.outcomeStatement", "title"]);
  });

  it("create accepts the limits", async () => {
    rpcResult = { data: NEW_SUB, error: null };
    tables.subquests.push(subquestRow(NEW_SUB, A, QUEST, STAGE));
    const res = await calls.create({
      ...VALID_NEW,
      title: "x".repeat(120),
      intendedOutcome: "y".repeat(2000),
      milestones: Array.from({ length: 20 }, () => VALID_NEW.milestones[0]),
    });
    expect(res.status).toBe(201);
  });

  it("answers 400 for a body that is not JSON", async () => {
    await bad("{not json")();
  });

  it.each([
    ["unknown key", { title: "a", outcomeStatement: "b", extra: 1 }],
    ["blank title", { title: " ", outcomeStatement: "b" }],
    ["long outcome", { title: "a", outcomeStatement: "b".repeat(2001) }],
  ])("add milestone rejects %s", async (_label, body) => {
    await bad(body, (b) => calls.addMilestone(b))();
  });

  it.each([
    ["unknown key", { evidence: "e", userId: B }],
    ["long evidence", { evidence: "e".repeat(2001) }],
    ["long notes", { notes: "n".repeat(2001) }],
    ["evidence that is not text", { evidence: 5 }],
  ])("complete milestone rejects %s", async (_label, body) => {
    await bad(body, (b) => calls.completeMilestone(b))();
  });

  it.each([
    ["unknown key", { owner_id: B }],
    ["long explanation", { confirmIncomplete: true, explanation: "x".repeat(2001) }],
    ["a malformed acknowledged id", { confirmIncomplete: true, acknowledgedPendingIds: ["nope"] }],
    ["a confirmation that is not a boolean", { confirmIncomplete: "yes" }],
  ])("complete subquest rejects %s", async (_label, body) => {
    await bad(body, (b) => calls.completeSubquest(b))();
  });

  it("answers 400 when the database refuses a value", async () => {
    rpcResult = { data: null, error: { code: "23514", message: "violates check SECRET" } };
    const res = await calls.addMilestone();
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).not.toContain("SECRET");
  });
});

describe("GET list and detail", () => {
  it("lists the stage's subquests with milestone counts", async () => {
    tables.milestones[1] = milestoneRow(M1, A, SUB, 0, { completed_at: "2026-12-21T10:00:00Z" });
    const res = await calls.list();

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await res.json()).toEqual({
      subquests: [
        {
          id: SUB,
          questId: QUEST,
          stageId: STAGE,
          title: "Newsletter pilot",
          intendedOutcome: "Three issues out",
          effort: "small",
          deadline: null,
          importance: "high",
          status: "backlog",
          slot: null,
          createdAt: "2026-12-20T10:00:00Z",
          completedAt: null,
          completionEvidence: null,
          completionNotes: null,
          milestoneCount: 2,
          completedMilestoneCount: 1,
        },
      ],
    });
  });

  it("lists nothing for a stage with no subquests", async () => {
    tables.subquests = [];
    expect(await (await calls.list()).json()).toEqual({ subquests: [] });
  });

  it("shows one subquest with its milestones in order and no decision", async () => {
    const res = await calls.show();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.subquest).toMatchObject({ id: SUB, title: "Newsletter pilot", slot: null });
    expect(json.milestones.map((m: { id: string }) => m.id)).toEqual([M1, M2]);
    expect(json.milestones[0]).toEqual({
      id: M1,
      title: "Issue 1",
      outcomeStatement: "Issue 1 is sent",
      position: 0,
      status: "pending",
      completedAt: null,
      evidence: null,
      notes: null,
    });
    expect(json.decision).toBeNull();
  });

  it("includes the decision when there is one", async () => {
    tables.subquest_decisions = [
      {
        owner_id: A,
        subquest_id: SUB,
        explanation: "Cancelled",
        pending_milestone_ids: [M2],
        created_at: "2026-12-22T10:00:00Z",
      },
    ];
    expect((await (await calls.show()).json()).decision).toEqual({
      explanation: "Cancelled",
      pendingMilestoneIds: [M2],
      createdAt: "2026-12-22T10:00:00Z",
    });
  });
});

describe("POST create", () => {
  beforeEach(() => {
    rpcResult = { data: NEW_SUB, error: null };
    tables.subquests.push(subquestRow(NEW_SUB, A, QUEST, STAGE, { title: "Saved" }));
  });

  it("answers 201 with the saved subquest, and trims what it sends on", async () => {
    const res = await calls.create({
      ...VALID_NEW,
      title: "  Newsletter pilot  ",
      effort: "",
      deadline: "",
      importance: null,
    });

    expect(res.status).toBe(201);
    expect((await res.json()).subquest.id).toBe(NEW_SUB);
    expect(rpc).toHaveBeenCalledWith("create_subquest", {
      p_stage_id: STAGE,
      p_title: "Newsletter pilot",
      p_outcome: "Three issues out",
      p_effort: null,
      p_deadline: null,
      p_importance: null,
      p_milestones: VALID_NEW.milestones,
    });
  });

  it("sends no user id: the owner is the session's", async () => {
    await calls.create();
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(A);
  });

  it("answers 409 for an archived stage", async () => {
    rpcResult = { data: null, error: { code: "P0409", message: "stage_archived" } };
    const res = await calls.create();

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "stage_archived" });
  });

  it("answers 500 without the database's words when something unexpected fails", async () => {
    rpcResult = { data: null, error: { code: "XX000", message: "Newsletter pilot leaked" } };
    const res = await calls.create();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong", code: "server_error" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("Newsletter pilot");
  });
});

describe("POST milestones", () => {
  it("answers 201 with the new milestone", async () => {
    rpcResult = { data: milestoneRow(id(44), A, SUB, 2), error: null };
    const res = await calls.addMilestone({ title: " Issue 3 ", outcomeStatement: "Third" });

    expect(res.status).toBe(201);
    expect((await res.json()).milestone).toMatchObject({ id: id(44), position: 2, status: "pending" });
    expect(rpc).toHaveBeenCalledWith("add_milestone", {
      p_subquest_id: SUB,
      p_title: "Issue 3",
      p_outcome: "Third",
    });
  });

  it("answers 409 for a completed subquest", async () => {
    rpcResult = { data: null, error: { code: "P0409", message: "subquest_completed" } };
    const res = await calls.addMilestone();

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "completed" });
  });
});

describe("POST milestone complete", () => {
  it("answers 200 with the completion", async () => {
    rpcResult = {
      data: milestoneRow(M1, A, SUB, 0, { completed_at: "2026-12-21T10:00:00Z", evidence: "e", notes: "n" }),
      error: null,
    };
    const res = await calls.completeMilestone({ evidence: " e ", notes: "n" });

    expect(res.status).toBe(200);
    expect((await res.json()).milestone).toMatchObject({
      status: "completed",
      completedAt: "2026-12-21T10:00:00Z",
      evidence: "e",
      notes: "n",
    });
    expect(rpc).toHaveBeenCalledWith("complete_milestone", {
      p_milestone_id: M1,
      p_evidence: "e",
      p_notes: "n",
    });
  });

  it("sends nothing for evidence and notes left out", async () => {
    rpcResult = { data: milestoneRow(M1, A, SUB, 0), error: null };
    await calls.completeMilestone({});
    expect(rpc).toHaveBeenCalledWith("complete_milestone", {
      p_milestone_id: M1,
      p_evidence: null,
      p_notes: null,
    });
  });

  it("answers 409 for a milestone of a completed subquest", async () => {
    rpcResult = { data: null, error: { code: "P0409", message: "subquest_completed" } };
    expect((await calls.completeMilestone()).status).toBe(409);
  });
});

describe("POST subquest complete", () => {
  const completed = subquestRow(SUB, A, QUEST, STAGE, {
    status: "completed",
    completed_at: "2026-12-22T10:00:00Z",
    completion_evidence: "Three sent",
  });

  it("answers 200 with the subquest, milestones and decision", async () => {
    rpcResult = { data: completed, error: null };
    tables.subquests[0] = completed;
    const res = await calls.completeSubquest({ evidence: "Three sent", notes: "" });

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.subquest).toMatchObject({ status: "completed", completionEvidence: "Three sent", slot: null });
    expect(json.milestones).toHaveLength(2);
    expect(rpc).toHaveBeenCalledWith("complete_subquest", {
      p_subquest_id: SUB,
      p_evidence: "Three sent",
      p_notes: null,
      p_confirm_incomplete: false,
      p_explanation: null,
      p_acknowledged_ids: null,
    });
  });

  it("passes a confirmation with its explanation and the acknowledged ids", async () => {
    rpcResult = { data: completed, error: null };
    await calls.completeSubquest({
      confirmIncomplete: true,
      explanation: "  Cancelled  ",
      acknowledgedPendingIds: [M1, M2],
    });

    expect(rpc).toHaveBeenCalledWith("complete_subquest", {
      p_subquest_id: SUB,
      p_evidence: null,
      p_notes: null,
      p_confirm_incomplete: true,
      p_explanation: "Cancelled",
      p_acknowledged_ids: [M1, M2],
    });
  });

  it("answers 409 incomplete_milestones with the pending list, in order", async () => {
    rpcResult = { data: null, error: { code: "P0409", message: "incomplete_milestones" } };
    const res = await calls.completeSubquest({});

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "Some milestones are not complete.",
      code: "incomplete_milestones",
      pendingMilestones: [
        { id: M1, title: "Issue 1" },
        { id: M2, title: "Issue 2" },
      ],
    });
  });

  it("lists only what is still pending", async () => {
    tables.milestones[1] = milestoneRow(M1, A, SUB, 0, { completed_at: "2026-12-21T10:00:00Z" });
    rpcResult = { data: null, error: { code: "P0409", message: "incomplete_milestones" } };

    expect((await (await calls.completeSubquest({})).json()).pendingMilestones).toEqual([
      { id: M2, title: "Issue 2" },
    ]);
  });

  it("answers 409 stale when the pending milestones changed", async () => {
    rpcResult = { data: null, error: { code: "P0409", message: "pending_changed" } };
    const res = await calls.completeSubquest({ confirmIncomplete: true, explanation: "x", acknowledgedPendingIds: [M1] });

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "stale" });
  });

  it("answers 400 on the explanation field when it is blank", async () => {
    rpcResult = { data: null, error: { code: "P0400", message: "explanation_required" } };
    const res = await calls.completeSubquest({ confirmIncomplete: true, explanation: "  ", acknowledgedPendingIds: [M1, M2] });

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid", fieldErrors: { explanation: expect.any(String) } });
  });

  it("answers 409 for a subquest that cannot be completed", async () => {
    rpcResult = { data: null, error: { code: "P0409", message: "subquest_not_completable" } };
    expect(await (await calls.completeSubquest({})).json()).toMatchObject({ code: "not_completable" });
  });
});
