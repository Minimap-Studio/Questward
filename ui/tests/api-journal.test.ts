// The journal route, with the session and Supabase mocked. What is under test is
// the handler's own work: status codes, field messages, error mapping, taking the
// owner from the session and never fetching the link. The RPC and row-level
// security run against a real database in tests/db/journal.test.ts.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/journal/route";
import { createClient } from "@/libs/supabase/server";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REQUEST = "99999999-9999-4999-8999-999999999999";
const QUEST = "11111111-1111-4111-8111-111111111111";
const STAGE = "33333333-3333-4333-8333-333333333331";

let rpc: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.fn>;

const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "77777777-7777-4777-8777-777777777777",
  owner_id: A,
  quest_id: QUEST,
  stage_id: null,
  subquest_id: null,
  milestone_id: null,
  entry_type: "practice",
  origin: "manual",
  occurred_at: "2026-12-20T10:00:00+00:00",
  created_at: "2026-12-20T10:01:00+00:00",
  body: "Did the thing",
  work_url: null,
  work_status: null,
  contribution: null,
  result: null,
  lesson: null,
  resume_note: null,
  client_request_id: REQUEST,
  ...over,
});

function signedIn(userId: string | null) {
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null as unknown }),
    },
    rpc,
  } as never);
}

const valid = (over: Record<string, unknown> = {}) => ({
  clientRequestId: REQUEST,
  questId: QUEST,
  entryType: "practice",
  occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
  body: "Did the thing",
  ...over,
});

const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/journal", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );

beforeEach(() => {
  rpc = vi.fn(async () => ({ data: { entry: row(), created: true }, error: null }));
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  signedIn(A);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/journal", () => {
  it("answers 401 when signed out, and never reaches the database", async () => {
    signedIn(null);
    const res = await post(valid());
    expect(res.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 400 for malformed JSON", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("creates with 201, then answers 200 with the original for a repeat", async () => {
    let res = await post(valid({ workUrl: "https://example.com/a", lesson: " Learned " }));
    expect(res.status).toBe(201);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const { entry } = await res.json();
    expect(entry).toMatchObject({ id: row().id, questId: QUEST, entryType: "practice" });
    expect(entry).not.toHaveProperty("ownerId");
    expect(entry).not.toHaveProperty("owner_id");
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_work_url: "https://example.com/a",
      p_lesson: "Learned",
      p_stage_id: null,
    });

    rpc.mockResolvedValueOnce({ data: { entry: row(), created: false }, error: null });
    res = await post(valid());
    expect(res.status).toBe(200);
    expect((await res.json()).entry.id).toBe(row().id);
  });

  it("drops a submitted owner or author id before the RPC", async () => {
    await post(valid({ ownerId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", authorId: "x", owner_id: "y" }));
    const args = JSON.stringify(rpc.mock.calls[0]);
    expect(args).not.toContain("bbbbbbbb");
    expect(Object.keys(rpc.mock.calls[0][1]).filter((k) => /owner|author|user/.test(k))).toEqual([]);
  });

  it("never fetches the work link", async () => {
    await post(valid({ workUrl: "https://example.com/never-fetched" }));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("turns empty optional strings into null", async () => {
    await post(valid({ stageId: "", workUrl: "  ", workStatus: "", lesson: "" }));
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_stage_id: null,
      p_work_url: null,
      p_work_status: null,
      p_lesson: null,
    });
  });

  it("answers 400 naming each missing required field", async () => {
    const res = await post({});
    expect(res.status).toBe(400);
    const { fields } = await res.json();
    expect(Object.keys(fields).sort()).toEqual(
      ["body", "clientRequestId", "entryType", "occurredAt", "questId"].sort()
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["a whitespace-only body", { body: "   \n " }, "body"],
    ["an empty quest", { questId: "" }, "questId"],
    ["a body over 2000 characters", { body: "x".repeat(2001) }, "body"],
    ["a lesson over 1000 characters", { lesson: "x".repeat(1001) }, "lesson"],
    ["a result over 1000 characters", { result: "x".repeat(1001) }, "result"],
    ["a contribution over 1000 characters", { contribution: "x".repeat(1001) }, "contribution"],
    ["a resume note over 1000 characters", { resumeNote: "x".repeat(1001) }, "resumeNote"],
    ["a link over 2048 characters", { workUrl: `https://example.com/${"a".repeat(2040)}` }, "workUrl"],
    ["a date more than 5 minutes ahead", { occurredAt: new Date(Date.now() + 600_000).toISOString() }, "occurredAt"],
    ["a date without an offset", { occurredAt: "2026-12-20T10:00" }, "occurredAt"],
    ["a decision", { entryType: "decision" }, "entryType"],
    ["a review", { entryType: "review" }, "entryType"],
    ["an unknown type", { entryType: "diary" }, "entryType"],
    ["a javascript: link", { workUrl: "javascript:alert(1)" }, "workUrl"],
    ["an ftp: link", { workUrl: "ftp://example.com/file" }, "workUrl"],
    ["a data: link", { workUrl: "data:text/html,hi" }, "workUrl"],
    ["a link with no host", { workUrl: "https://" }, "workUrl"],
    ["a bad link status", { workStatus: "done" }, "workStatus"],
    ["a stage id that is not a uuid", { stageId: "nope" }, "stageId"],
  ])("answers 400 for %s", async (_name, over, field) => {
    const res = await post(valid(over));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(Object.keys(json.fields)).toEqual([field]);
    expect(typeof json.fields[field]).toBe("string");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("allows a past date and a date a minute ahead", async () => {
    expect((await post(valid({ occurredAt: "2020-01-01T00:00:00+02:00" }))).status).toBe(201);
    expect(
      (await post(valid({ occurredAt: new Date(Date.now() + 60_000).toISOString() }))).status
    ).toBe(201);
  });

  it("accepts http and https links, any case", async () => {
    expect((await post(valid({ workUrl: "http://example.com" }))).status).toBe(201);
    expect((await post(valid({ workUrl: "HTTPS://example.com/x" }))).status).toBe(201);
  });

  it("answers 404 for a link the database cannot see, without database text", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "QW404", message: "journal_link_not_found", hint: "stageId" },
    });
    const res = await post(valid({ stageId: STAGE }));
    expect(res.status).toBe(404);
    expect(JSON.stringify(await res.json())).not.toContain("journal_link_not_found");
  });

  it("answers 400 naming the field for a link under the wrong parent", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "QW400", message: "journal_link_mismatch", hint: "milestoneId" },
    });
    const res = await post(valid({ stageId: STAGE }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(Object.keys(json.fields)).toEqual(["milestoneId"]);
    expect(JSON.stringify(json)).not.toContain("journal_link_mismatch");
  });

  it("answers 500 without database text, and logs no free text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "XX000", message: "secret db text: my private body" },
    });
    const res = await post(valid({ body: "my private body" }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("private");
    expect(JSON.stringify(log.mock.calls)).not.toContain("private");
  });
});
