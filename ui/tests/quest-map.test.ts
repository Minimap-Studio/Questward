// The progression map's status rule, loader and endpoint, with Supabase mocked.
// Row-level security and the real tables are tested in tests/db/progression-map.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/quests/[questId]/map/route";
import { deriveStageStatus, getQuestMap } from "@/libs/quests/map";
import { createClient } from "@/libs/supabase/server";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const QUEST_A = "11111111-1111-4111-8111-111111111111";
const QUEST_B = "11111111-1111-4111-8111-222222222222";
const MISSING = "22222222-2222-4222-8222-222222222222";
const [TEXT, NEWSLETTER, VIDEO, AUDIO, OLD] = [1, 2, 3, 4, 5].map(
  (n) => `33333333-3333-4333-8333-33333333333${n}`
);
const SKILL = "55555555-5555-4555-8555-555555555555";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let queried: string[];
let failure: { code: string; message: string } | null;

// A read-only query builder: it has no insert, update or delete, so a loader
// that wrote anything would throw.
function table(name: string) {
  queried.push(name);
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
      const key = (row: Row) => row[column] as number | string;
      result.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
      return builder;
    },
    maybeSingle: async () => ({ data: failure ? undefined : (result[0] ?? null), error: failure }),
    then: (resolve: (value: unknown) => unknown) =>
      resolve({ data: failure ? undefined : result, error: failure }),
  };
  return builder;
}

const client = { from: (name: string) => table(name) } as never;

function signedIn(userId: string | null, error: unknown = null) {
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error }) },
    from: (name: string) => table(name),
  } as never);
}

const stage = (id: string, title: string, position: number, extra: Row = {}) => ({
  id,
  owner_id: A,
  quest_id: QUEST_A,
  title,
  purpose: null as string | null,
  capabilities: null as string | null,
  pilot_suggestion: null as string | null,
  position,
  assessed_available: false,
  completed_at: null as string | null,
  archived_at: null as string | null,
  remaining_questions: null as string[] | null,
  ...extra,
});

beforeEach(() => {
  failure = null;
  queried = [];
  tables = {
    quests: [
      { id: QUEST_A, owner_id: A, title: "Bill Nye", current_stage_id: null },
      { id: QUEST_B, owner_id: B, title: "Secret", current_stage_id: null },
    ],
    quest_stages: [
      stage(NEWSLETTER, "Newsletter", 1, { purpose: "Build a habit of publishing." }),
      stage(TEXT, "Short-form text", 0),
      stage(AUDIO, "Podcast", 3),
      stage(VIDEO, "YouTube", 2),
      stage(OLD, "Retired", 4, { archived_at: "2026-12-01T00:00:00Z" }),
      { ...stage("33333333-3333-4333-8333-333333333399", "Not yours", 0), owner_id: B, quest_id: QUEST_B },
    ],
    stage_criteria: [
      { id: "c1", owner_id: A, stage_id: NEWSLETTER, description: "Second", position: 1 },
      { id: "c2", owner_id: A, stage_id: NEWSLETTER, description: "First", position: 0 },
    ],
    stage_skills: [{ id: "k1", owner_id: A, stage_id: NEWSLETTER, skill_id: SKILL }],
    evidence_links: [],
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
  signedIn(A);
});

describe("deriveStageStatus", () => {
  const status = (isCurrent: boolean, completedAt: string | null, assessedAvailable: boolean) =>
    deriveStageStatus({ isCurrent, completedAt, assessedAvailable });
  const DONE = "2026-12-01T00:00:00Z";

  it.each([
    [true, DONE, true, "current"],
    [true, DONE, false, "current"],
    [true, null, true, "current"],
    [true, null, false, "current"],
    [false, DONE, true, "completed"],
    [false, DONE, false, "completed"],
    [false, null, true, "available"],
    [false, null, false, "later"],
  ] as const)("is %s/%s/%s -> %s", (isCurrent, completedAt, assessed, expected) => {
    expect(status(isCurrent, completedAt, assessed)).toBe(expected);
  });
});

describe("getQuestMap", () => {
  it("lists non-archived stages in saved order, with criteria in order", async () => {
    const map = await getQuestMap(client, A, QUEST_A);

    expect(map?.title).toBe("Bill Nye");
    expect(map?.stages.map((s) => s.name)).toEqual(["Short-form text", "Newsletter", "YouTube", "Podcast"]);
    expect(map?.stages[1]).toMatchObject({
      purpose: "Build a habit of publishing.",
      readinessCriteria: ["First", "Second"],
      remainingQuestions: [],
      evidence: [],
    });
  });

  it("follows a changed saved order and leaves archived stages out", async () => {
    tables.quest_stages = tables.quest_stages.map((row) => {
      if (row.id === AUDIO) return { ...row, position: 0 };
      if (row.id === TEXT) return { ...row, position: 3 };
      return row;
    });
    const map = await getQuestMap(client, A, QUEST_A);
    expect(map?.stages.map((s) => s.name)).toEqual(["Podcast", "Newsletter", "YouTube", "Short-form text"]);
    expect(map?.stages.some((s) => s.id === OLD)).toBe(false);
  });

  it("derives status from the current stage, completion and assessment, keeping the dates", async () => {
    tables.quests[0].current_stage_id = TEXT;
    tables.quest_stages = tables.quest_stages.map((row) => {
      if (row.id === TEXT) return { ...row, completed_at: "2026-11-01T00:00:00Z" };
      if (row.id === NEWSLETTER) return { ...row, completed_at: "2026-11-02T00:00:00Z", assessed_available: true };
      if (row.id === VIDEO) return { ...row, assessed_available: true };
      return row;
    });
    const map = await getQuestMap(client, A, QUEST_A);

    expect(map?.stages.map((s) => s.status)).toEqual(["current", "completed", "available", "later"]);
    expect(map?.stages[0].completedAt).toBe("2026-11-01T00:00:00Z");
    expect(map?.stages[1].assessedAvailable).toBe(true);
  });

  it("marks none as current when the quest has no current stage", async () => {
    const map = await getQuestMap(client, A, QUEST_A);
    expect(map?.stages.some((s) => s.status === "current")).toBe(false);
  });

  it("shows evidence linked to the stage and to its skills once each, and nothing else", async () => {
    tables.evidence_links = [
      { id: "e1", owner_id: A, label: "Stage proof", url: "https://example.com", stage_id: NEWSLETTER, skill_id: null, created_at: "1" },
      { id: "e2", owner_id: A, label: "Skill proof", url: null, stage_id: null, skill_id: SKILL, created_at: "2" },
      { id: "e3", owner_id: A, label: "Both", url: null, stage_id: NEWSLETTER, skill_id: SKILL, created_at: "3" },
      { id: "e4", owner_id: A, label: "Other skill", url: null, stage_id: null, skill_id: "other", created_at: "4" },
      { id: "e5", owner_id: B, label: "Not yours", url: null, stage_id: NEWSLETTER, skill_id: null, created_at: "5" },
    ];
    const map = await getQuestMap(client, A, QUEST_A);

    expect(map?.stages[1].evidence).toEqual([
      { id: "e1", label: "Stage proof", url: "https://example.com" },
      { id: "e3", label: "Both", url: null },
      { id: "e2", label: "Skill proof", url: null },
    ]);
    expect(map?.stages[0].evidence).toEqual([]);
  });

  it("is not changed by adding evidence: current stage and statuses stay put", async () => {
    tables.quests[0].current_stage_id = VIDEO;
    const before = await getQuestMap(client, A, QUEST_A);
    tables.evidence_links = [
      { id: "e2", owner_id: A, label: "Skill proof", url: null, stage_id: null, skill_id: SKILL, created_at: "2" },
    ];
    const after = await getQuestMap(client, A, QUEST_A);

    expect(after?.stages.map((s) => [s.id, s.status])).toEqual(before?.stages.map((s) => [s.id, s.status]));
    expect(tables.quests[0].current_stage_id).toBe(VIDEO);
  });

  it("returns null for another user's quest and a missing one", async () => {
    expect(await getQuestMap(client, A, QUEST_B)).toBeNull();
    expect(await getQuestMap(client, A, MISSING)).toBeNull();
  });

  it("returns an empty path for a quest with no non-archived stages", async () => {
    tables.quest_stages = tables.quest_stages.filter((row) => row.id === OLD);
    expect((await getQuestMap(client, A, QUEST_A))?.stages).toEqual([]);
  });

  it("uses a fixed number of read queries and no writes", async () => {
    await getQuestMap(client, A, QUEST_A);
    // quest, stages, criteria, stage_skills, stage evidence, skill evidence.
    expect(queried).toHaveLength(6);
    expect(queried.filter((name) => name === "quest_stages")).toHaveLength(1);
  });
});

describe("GET /api/quests/:questId/map", () => {
  const ctx = (questId: string) => ({ params: Promise.resolve({ questId }) });
  const get = (id: string) => GET(new NextRequest(`http://localhost/api/quests/${id}/map`), ctx(id));

  it("answers 401 when signed out, and reads nothing", async () => {
    signedIn(null);
    expect((await get(QUEST_A)).status).toBe(401);
    expect(queried).toEqual([]);
  });

  it("answers 400 for a malformed id", async () => {
    expect((await get("not-a-uuid")).status).toBe(400);
    expect(queried).toEqual([]);
  });

  it("answers the same 404 for someone else's quest and a missing one", async () => {
    const other = await get(QUEST_B);
    const missing = await get(MISSING);
    expect(other.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await other.json()).toEqual(await missing.json());
  });

  it("returns the map, private and uncached", async () => {
    const res = await get(QUEST_A);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.questId).toBe(QUEST_A);
    expect(body.stages.map((s: { name: string }) => s.name)).toEqual([
      "Short-form text",
      "Newsletter",
      "YouTube",
      "Podcast",
    ]);
    expect(JSON.stringify(body)).not.toContain("Not yours");
  });

  it("answers 500 without stage names or database text in the log", async () => {
    failure = { code: "XX000", message: "Newsletter secret text" };
    const res = await get(QUEST_A);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain("secret");
  });
});
