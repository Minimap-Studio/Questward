// The quest and skill route handlers, with the session and Supabase mocked. What
// is under test is each handler's own work: status codes, field paths, error
// mapping, and taking the owner from the session. save_quest itself and row-level
// security are tested against a real database in tests/db.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as list, POST as create } from "@/app/api/quests/route";
import { GET as show, PUT as save } from "@/app/api/quests/[questId]/route";
import { GET as listSkills, POST as createSkill } from "@/app/api/skills/route";
import { createClient } from "@/libs/supabase/server";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const QUEST_A = "11111111-1111-4111-8111-111111111111";
const QUEST_B = "11111111-1111-4111-8111-222222222222";
const MISSING = "22222222-2222-4222-8222-222222222222";
const STAGE_1 = "33333333-3333-4333-8333-333333333331";
const STAGE_2 = "33333333-3333-4333-8333-333333333332";
const STAGE_OLD = "33333333-3333-4333-8333-333333333339";
const CRITERION = "44444444-4444-4444-8444-444444444444";
const SKILL = "55555555-5555-4555-8555-555555555555";
const NEW_ID = "66666666-6666-4666-8666-666666666666";

type Row = Record<string, unknown>;
type DbError = { code: string; message: string } | null;

let tables: Record<string, Row[]>;
let failure: DbError;
let insertFailure: DbError;
let rpc: ReturnType<typeof vi.fn>;
let rpcResult: { data: unknown; error: DbError };
let inserts: Row[];

const questRow = (id: string, owner: string, extra: Row = {}) => ({
  id,
  owner_id: owner,
  title: `Quest ${id.slice(-4)}`,
  purpose: "Purpose",
  audience: null as string | null,
  deadline: null as string | null,
  revision: 3,
  updated_at: "2026-12-20T10:00:00Z",
  ...extra,
});

// Just enough of the query builder. It filters by `eq` and `in` so a handler
// that forgot to scope by owner would show other users' rows.
function table(name: string) {
  let result = [...(tables[name] ?? [])];
  let inserted = false;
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
    order: () => builder,
    maybeSingle: async () => ({ data: failure ? undefined : (result[0] ?? null), error: failure }),
    insert: (values: Row) => {
      const row = { id: NEW_ID, ...values };
      inserts.push(row);
      inserted = true;
      if (!failure && !insertFailure) result = [row];
      return builder;
    },
    single: async () => {
      const error = failure ?? (inserted ? insertFailure : null);
      return { data: error ? undefined : result[0], error };
    },
    then: (resolve: (value: unknown) => unknown) =>
      resolve({ data: failure ? undefined : result, error: failure }),
  };
  return builder;
}

function signedIn(userId: string | null, error: unknown = null) {
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error }),
    },
    from: (name: string) => table(name),
    rpc,
  } as never);
}

const request = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

const ctx = (questId: string) => ({ params: Promise.resolve({ questId }) });
const get = (id: string) => show(request(`/api/quests/${id}`, "GET"), ctx(id));
const put = (id: string, body: unknown) => save(request(`/api/quests/${id}`, "PUT", body), ctx(id));
const post = (body: unknown) => create(request("/api/quests", "POST", body));

const VALID_NEW = {
  title: "Operation Bill Nye",
  purpose: "Explain technology like Bill Nye explained science.",
  stages: [{ name: "Text" }, { name: "Newsletter" }, { name: "Video" }, { name: "Audio" }],
};

const VALID_SAVE = {
  revision: 3,
  title: "Operation Bill Nye",
  purpose: "Purpose",
  stages: [{ id: STAGE_1, name: "Text" }],
  archiveStageIds: [] as string[],
  deleteStageIds: [] as string[],
};

beforeEach(() => {
  failure = null;
  insertFailure = null;
  inserts = [];
  rpcResult = { data: QUEST_A, error: null };
  rpc = vi.fn(async (name: string) =>
    name === "referenced_stage_ids" ? { data: [STAGE_1], error: null } : rpcResult
  );
  tables = {
    quests: [
      questRow(QUEST_A, A, { audience: "Everyone", deadline: "2031-02-03" }),
      questRow(QUEST_B, B),
    ],
    quest_stages: [
      {
        id: STAGE_1, owner_id: A, quest_id: QUEST_A, title: "Text", purpose: "Write",
        capabilities: "Prose", pilot_suggestion: "Newsletter", position: 0, archived_at: null,
      },
      {
        id: STAGE_OLD, owner_id: A, quest_id: QUEST_A, title: "Old", purpose: null,
        capabilities: null, pilot_suggestion: null, position: 1, archived_at: "2026-12-19T10:00:00Z",
      },
    ],
    stage_criteria: [
      { id: CRITERION, owner_id: A, stage_id: STAGE_1, description: "Ships weekly", position: 0 },
    ],
    stage_skills: [{ id: NEW_ID, owner_id: A, stage_id: STAGE_1, skill_id: SKILL }],
    skills: [
      { id: SKILL, owner_id: A, name: "Writing" },
      { id: MISSING, owner_id: B, name: "Secret" },
    ],
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
  signedIn(A);
});

describe("signed out", () => {
  beforeEach(() => signedIn(null));

  it.each([
    ["GET /api/quests", () => list()],
    ["POST /api/quests", () => post(VALID_NEW)],
    ["GET /api/quests/:id", () => get(QUEST_A)],
    ["PUT /api/quests/:id", () => put(QUEST_A, VALID_SAVE)],
    ["GET /api/skills", () => listSkills()],
    ["POST /api/skills", () => createSkill(request("/api/skills", "POST", { name: "x" }))],
  ])("%s answers 401 and touches nothing", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it("does not turn an unreachable auth service into a 401", async () => {
    signedIn(null, { name: "AuthRetryableFetchError", status: 0 });
    expect((await list()).status).toBe(500);
  });
});

describe("GET /api/quests", () => {
  it("lists only the signed-in user's quests", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await res.json()).toEqual([
      {
        id: QUEST_A,
        title: "Quest 1111",
        purpose: "Purpose",
        deadline: "2031-02-03",
        updatedAt: "2026-12-20T10:00:00Z",
      },
    ]);
  });

  it("answers an empty list for a user with no quests", async () => {
    signedIn(MISSING);
    expect(await (await list()).json()).toEqual([]);
  });

  it("does not leak the database's message", async () => {
    failure = { code: "XX000", message: "secret column detail" };
    const res = await list();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain("secret");
  });
});

describe("POST /api/quests", () => {
  it("creates a quest and answers 201", async () => {
    const res = await post(VALID_NEW);
    expect(res.status).toBe(201);
    expect((await res.json()).quest.id).toBe(QUEST_A);
    expect(rpc).toHaveBeenCalledWith("save_quest", {
      p_quest_id: null,
      p_payload: {
        title: "Operation Bill Nye",
        purpose: "Explain technology like Bill Nye explained science.",
        audience: "",
        deadline: null,
        stages: [
          { name: "Text", purpose: "", capabilities: "", suggestedPilot: "", criteria: [], skillIds: [] },
          { name: "Newsletter", purpose: "", capabilities: "", suggestedPilot: "", criteria: [], skillIds: [] },
          { name: "Video", purpose: "", capabilities: "", suggestedPilot: "", criteria: [], skillIds: [] },
          { name: "Audio", purpose: "", capabilities: "", suggestedPilot: "", criteria: [], skillIds: [] },
        ],
      },
    });
  });

  it("ignores a submitted owner by rejecting it", async () => {
    for (const extra of [{ owner_id: B }, { userId: B }, { user_id: B }]) {
      const res = await post({ ...VALID_NEW, ...extra });
      expect(res.status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 400 with an error per field, under the field's path", async () => {
    const res = await post({
      title: "   ",
      purpose: "",
      stages: [{ name: "Text" }, { name: "  " }],
    });
    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors).toEqual({
      title: "This field is required.",
      purpose: "This field is required.",
      "stages.1.name": "This field is required.",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("needs at least one stage", async () => {
    for (const stages of [[], undefined] as unknown[]) {
      const res = await post({ title: "T", purpose: "P", stages });
      expect(res.status).toBe(400);
      expect((await res.json()).fieldErrors.stages).toBe("A quest needs at least one stage.");
    }
  });

  it("holds the limits on the server", async () => {
    const tooMany = Array.from({ length: 21 }, (_, i) => ({ name: `S${i}` }));
    expect((await post({ ...VALID_NEW, stages: tooMany })).status).toBe(400);
    expect((await post({ ...VALID_NEW, title: "x".repeat(121) })).status).toBe(400);
    expect((await post({ ...VALID_NEW, title: "x".repeat(120) })).status).toBe(201);
    const criteria = Array.from({ length: 21 }, () => ({ text: "c" }));
    expect((await post({ ...VALID_NEW, stages: [{ name: "S", criteria }] })).status).toBe(400);
    expect(
      (await post({ ...VALID_NEW, stages: [{ name: "S", criteria: [{ text: "c".repeat(501) }] }] })).status
    ).toBe(400);
  });

  it("does not take ids for new stages", async () => {
    const res = await post({ ...VALID_NEW, stages: [{ id: STAGE_1, name: "Text" }] });
    expect(res.status).toBe(400);
  });

  it("answers 400 for a body that is not JSON", async () => {
    expect((await post("{not json")).status).toBe(400);
  });

  it("answers 404 when a linked skill is not the user's", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "skill_not_found" } };
    const res = await post({ ...VALID_NEW, stages: [{ name: "Text", skillIds: [MISSING] }] });
    expect(res.status).toBe(404);
  });

  it("answers 500 without the database's message for an unexpected failure", async () => {
    rpcResult = { data: null, error: { code: "XX000", message: "secret title text" } };
    const res = await post(VALID_NEW);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });
});

describe("GET /api/quests/:questId", () => {
  it("returns the quest and its stages, archived ones included, with referenced flags", async () => {
    const res = await get(QUEST_A);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      quest: {
        id: QUEST_A, title: "Quest 1111", purpose: "Purpose", audience: "Everyone",
        deadline: "2031-02-03", revision: 3, updatedAt: "2026-12-20T10:00:00Z",
      },
      stages: [
        {
          id: STAGE_1, name: "Text", purpose: "Write", capabilities: "Prose",
          suggestedPilot: "Newsletter", position: 0, archivedAt: null, referenced: true,
          criteria: [{ id: CRITERION, text: "Ships weekly" }], skillIds: [SKILL],
        },
        {
          id: STAGE_OLD, name: "Old", purpose: null, capabilities: null,
          suggestedPilot: null, position: 1, archivedAt: "2026-12-19T10:00:00Z", referenced: false,
          criteria: [], skillIds: [],
        },
      ],
    });
  });

  it("answers the same 404 for someone else's quest, a missing one and a malformed id", async () => {
    const answers = [];
    for (const id of [QUEST_B, MISSING, "not-a-uuid"]) {
      const res = await get(id);
      answers.push([res.status, await res.json()]);
    }
    expect(answers[0][0]).toBe(404);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
  });
});

describe("PUT /api/quests/:questId", () => {
  it("saves and returns the latest quest and stages", async () => {
    const res = await put(QUEST_A, VALID_SAVE);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.quest.id).toBe(QUEST_A);
    expect(body.stages).toHaveLength(2);
    expect(rpc).toHaveBeenCalledWith(
      "save_quest",
      expect.objectContaining({ p_quest_id: QUEST_A, p_payload: expect.objectContaining({ revision: 3 }) })
    );
  });

  it("takes the quest from the URL and the owner from the session, never the body", async () => {
    const res = await put(QUEST_A, { ...VALID_SAVE, id: QUEST_B, owner_id: B });
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 404 for a malformed id without calling the database", async () => {
    expect((await put("nope", VALID_SAVE)).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 400 with field paths for empty required text, keeping the rest to the client", async () => {
    const res = await put(QUEST_A, {
      ...VALID_SAVE,
      title: " ",
      stages: [{ id: STAGE_1, name: "Text", criteria: [{ text: "ok" }, { text: "   " }] }, { name: "" }],
    });
    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors).toEqual({
      title: "This field is required.",
      "stages.0.criteria.1.text": "This field is required.",
      "stages.1.name": "This field is required.",
    });
  });

  it("needs a revision and refuses a stage listed twice", async () => {
    const { revision, ...withoutRevision } = VALID_SAVE;
    expect((await put(QUEST_A, withoutRevision)).status).toBe(400);

    const twice = await put(QUEST_A, {
      ...VALID_SAVE,
      stages: [{ id: STAGE_1, name: "Text" }],
      archiveStageIds: [STAGE_1],
    });
    expect(twice.status).toBe(400);
    expect((await twice.json()).fieldErrors).toHaveProperty("archiveStageIds.0");
  });

  it("answers 409 stale when the revision is old, and says so in plain English", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "stale_revision" } };
    const res = await put(QUEST_A, VALID_SAVE);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "This quest changed somewhere else. Your edits are still here and have not been saved.",
      code: "stale",
    });
  });

  it("answers 409 referenced when a stage with recorded work is deleted", async () => {
    rpcResult = { data: null, error: { code: "23503", message: "stage_referenced" } };
    const res = await put(QUEST_A, { ...VALID_SAVE, stages: [], deleteStageIds: [STAGE_1] });
    // `stages: []` is refused by the schema before the database is asked.
    expect(res.status).toBe(400);

    const ok = await put(QUEST_A, {
      ...VALID_SAVE,
      stages: [{ name: "Another" }],
      deleteStageIds: [STAGE_1],
    });
    expect(ok.status).toBe(409);
    expect(await ok.json()).toEqual({
      error: "This stage has recorded work. Archive it to keep that history.",
      code: "referenced",
    });
  });

  it("answers 409 referenced, with its own explanation, for a criterion with recorded work", async () => {
    rpcResult = {
      data: null,
      error: { code: "23001", message: 'update or delete on table "stage_criteria" violates...' },
    };
    const res = await put(QUEST_A, VALID_SAVE);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("referenced");
    expect(body.error).toBe("This criterion has recorded work, so it cannot be removed.");
    expect(JSON.stringify(body)).not.toContain("violates");
  });

  it.each([
    ["quest_not_found"],
    ["stage_not_found"],
    ["criterion_not_found"],
    ["skill_not_found"],
  ])("answers 404 for %s", async (message) => {
    rpcResult = { data: null, error: { code: "P0001", message } };
    expect((await put(QUEST_A, VALID_SAVE)).status).toBe(404);
  });

  it.each([
    ["invalid_payload", "P0001"],
    ["new row for relation violates check constraint", "23514"],
    ["invalid input syntax for type date", "22007"],
  ])("answers 400 for %s", async (message, code) => {
    rpcResult = { data: null, error: { code, message } };
    const res = await put(QUEST_A, VALID_SAVE);
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).not.toContain("relation");
  });

  it("answers 500 for anything unexpected, without free text in the log", async () => {
    rpcResult = { data: null, error: { code: "XX000", message: "my private purpose" } };
    const res = await put(QUEST_A, VALID_SAVE);
    expect(res.status).toBe(500);
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain("private purpose");
  });
});

describe("/api/skills", () => {
  const add = (name: unknown) => createSkill(request("/api/skills", "POST", { name }));

  it("lists only the user's skills", async () => {
    expect(await (await listSkills()).json()).toEqual([{ id: SKILL, name: "Writing" }]);
  });

  it("adds a skill for the session user", async () => {
    const res = await add("  Editing ");
    expect(res.status).toBe(201);
    expect(inserts).toEqual([{ id: NEW_ID, name: "Editing", owner_id: A }]);
  });

  it("returns the skill the user already has, whatever the case", async () => {
    insertFailure = { code: "23505", message: "duplicate key value" };

    const res = await add("WRITING");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ skill: { id: SKILL, name: "Writing" } });
  });

  it("answers 400 for a missing or blank name", async () => {
    for (const name of [undefined, "", "   "]) {
      const res = await add(name);
      expect(res.status).toBe(400);
      expect((await res.json()).fieldErrors.name).toBe("This field is required.");
    }
    expect((await createSkill(request("/api/skills", "POST", { name: "x", owner_id: B }))).status).toBe(400);
  });
});
