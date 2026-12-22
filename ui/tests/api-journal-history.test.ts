// The journal history and resume-note route handlers (B012), with the session and
// Supabase mocked. What is under test is each handler's own work: sign-in, validation,
// cursors, the status for each database error, and what is sent to the database. The
// functions run against a real database in tests/db/journal-history.test.ts.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as history } from "@/app/api/quests/[questId]/journal/route";
import { GET as getNote, PUT as putNote } from "@/app/api/subquests/[subquestId]/resume-note/route";
import { decodeCursor, encodeCursor } from "@/libs/journal/history";
import { createClient } from "@/libs/supabase/server";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [QUEST, SUBQUEST] = [id(1), id(2)];

type DbError = { code: string; message: string } | null;

const CURSOR_PARTS = {
  occurredAt: "2026-12-20T10:00:00.123456Z",
  createdAt: "2026-12-20T11:00:00.654321Z",
  id: id(9),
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

beforeEach(() => {
  rpcResults = {};
  rpc = vi.fn(async (fn: string) => rpcResults[fn] ?? { data: {}, error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
  signedIn("user-a");
});

const dbError = (fn: string, code: string) => {
  rpcResults[fn] = { data: null, error: { code, message: "A user's secret text" } };
};

const getHistory = (query = "", questId = QUEST) =>
  history(new NextRequest(`http://localhost/api/quests/${questId}/journal${query}`), {
    params: Promise.resolve({ questId }),
  });

const note = (subquestId = SUBQUEST) => ({ params: Promise.resolve({ subquestId }) });
const put = (payload: unknown, subquestId = SUBQUEST) =>
  putNote(
    new NextRequest(`http://localhost/api/subquests/${subquestId}/resume-note`, {
      method: "PUT",
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
    note(subquestId)
  );

describe("cursors", () => {
  it("round-trip the three values exactly, microseconds included", () => {
    expect(decodeCursor(encodeCursor(CURSOR_PARTS))).toEqual(CURSOR_PARTS);
  });

  it("are opaque: the values are not readable in them", () => {
    expect(encodeCursor(CURSOR_PARTS)).not.toContain("2026");
    expect(encodeCursor(CURSOR_PARTS)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ["not a cursor", "hello"],
    ["empty", ""],
    ["standard base64 padding", "e30="],
    ["valid base64 of the wrong shape", Buffer.from('{"a":1}').toString("base64url")],
    ["too few parts", Buffer.from(JSON.stringify(["2026-12-20T10:00:00.123456Z"])).toString("base64url")],
    [
      "a timestamp without microseconds",
      Buffer.from(JSON.stringify(["2026-12-20T10:00:00Z", CURSOR_PARTS.createdAt, CURSOR_PARTS.id])).toString("base64url"),
    ],
    [
      "an id that is not a uuid",
      Buffer.from(JSON.stringify([CURSOR_PARTS.occurredAt, CURSOR_PARTS.createdAt, "x"])).toString("base64url"),
    ],
    [
      "SQL in a part",
      Buffer.from(JSON.stringify(["'; drop table x; --", CURSOR_PARTS.createdAt, CURSOR_PARTS.id])).toString("base64url"),
    ],
    ["far too long", "A".repeat(5000)],
  ])("refuse %s", (_label, cursor) => {
    expect(decodeCursor(cursor)).toBeNull();
  });
});

describe("GET /api/quests/[questId]/journal", () => {
  const page = {
    entries: [{ id: id(5), body: "One" }],
    nextCursor: CURSOR_PARTS,
  };

  it("returns a page with an opaque next cursor, 20 at a time by default", async () => {
    rpcResults.list_journal = { data: page, error: null };
    const res = await getHistory();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.entries).toEqual(page.entries);
    expect(decodeCursor(body.nextCursor)).toEqual(CURSOR_PARTS);
    expect(rpc).toHaveBeenCalledWith("list_journal", {
      p_quest_id: QUEST,
      p_limit: 20,
      p_after_occurred: null,
      p_after_created: null,
      p_after_id: null,
    });
  });

  it("has no next cursor on the last page", async () => {
    rpcResults.list_journal = { data: { entries: [], nextCursor: null }, error: null };
    expect(await (await getHistory()).json()).toEqual({ entries: [], nextCursor: null });
  });

  it("sends the cursor's three values as the database's own text, untouched", async () => {
    rpcResults.list_journal = { data: page, error: null };
    await getHistory(`?limit=5&cursor=${encodeCursor(CURSOR_PARTS)}`);
    expect(rpc).toHaveBeenCalledWith("list_journal", {
      p_quest_id: QUEST,
      p_limit: 5,
      p_after_occurred: "2026-12-20T10:00:00.123456Z",
      p_after_created: "2026-12-20T11:00:00.654321Z",
      p_after_id: id(9),
    });
  });

  it.each([
    ["a limit of 0", "?limit=0"],
    ["a limit over 50", "?limit=51"],
    ["a negative limit", "?limit=-1"],
    ["a limit that is not a number", "?limit=lots"],
    ["a tampered cursor", "?cursor=tampered"],
    ["a cursor with a bad id", `?cursor=${Buffer.from(JSON.stringify([CURSOR_PARTS.occurredAt, CURSOR_PARTS.createdAt, "x"])).toString("base64url")}`],
  ])("is 400 for %s, and asks the database nothing", async (_label, query) => {
    const res = await getHistory(query);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("takes a limit of exactly 50", async () => {
    rpcResults.list_journal = { data: { entries: [], nextCursor: null }, error: null };
    expect((await getHistory("?limit=50")).status).toBe(200);
  });

  it("is 404 for another user's quest, the same as a missing one", async () => {
    dbError("list_journal", "QW404");
    const res = await getHistory();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found.", code: "not_found" });
  });

  it("is 404 for a malformed id, without asking the database", async () => {
    expect((await getHistory("", "not-an-id")).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 401 when signed out, and asks the database nothing", async () => {
    signedIn(null);
    const res = await getHistory();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "unauthorized" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 500, not 401, when sign-in cannot be checked", async () => {
    signedIn(null, { name: "AuthRetryableFetchError", status: 0 });
    expect((await getHistory()).status).toBe(500);
  });

  it("never passes on a database message", async () => {
    dbError("list_journal", "XX000");
    const res = await getHistory();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });
});

describe("GET /api/subquests/[subquestId]/resume-note", () => {
  it("returns the note, its version and when it was saved", async () => {
    const point = { note: "Continue the caching analogy", version: 3, updatedAt: "2026-12-20T10:00:00Z" };
    rpcResults.get_resume_point = { data: point, error: null };
    const res = await getNote(new NextRequest("http://localhost/x"), note());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(point);
    expect(rpc).toHaveBeenCalledWith("get_resume_point", { p_subquest_id: SUBQUEST });
  });

  it("is 404 for another user's project, a missing one and a malformed id", async () => {
    dbError("get_resume_point", "QW404");
    expect((await getNote(new NextRequest("http://localhost/x"), note())).status).toBe(404);
    rpc.mockClear();
    expect((await getNote(new NextRequest("http://localhost/x"), note("nope"))).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 401 when signed out", async () => {
    signedIn(null);
    expect((await getNote(new NextRequest("http://localhost/x"), note())).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("PUT /api/subquests/[subquestId]/resume-note", () => {
  const point = { note: "New note", version: 4, updatedAt: "2026-12-20T10:00:00Z" };

  it("replaces the note, trimmed, with the version the caller read", async () => {
    rpcResults.replace_resume_note = { data: point, error: null };
    const res = await put({ note: "  New note  ", expectedVersion: 3 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(point);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("replace_resume_note", {
      p_subquest_id: SUBQUEST,
      p_note: "New note",
      p_expected_version: 3,
    });
  });

  it("clears the note with null, through the clear function", async () => {
    rpcResults.clear_resume_note = { data: { note: null, version: 4, updatedAt: null }, error: null };
    const res = await put({ note: null, expectedVersion: 3 });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("clear_resume_note", {
      p_subquest_id: SUBQUEST,
      p_expected_version: 3,
    });
  });

  it("takes version 0 for a project with no note yet", async () => {
    rpcResults.replace_resume_note = { data: point, error: null };
    expect((await put({ note: "First", expectedVersion: 0 })).status).toBe(200);
  });

  it.each([
    ["a blank note", { note: "   ", expectedVersion: 0 }],
    ["an empty note", { note: "", expectedVersion: 0 }],
    ["no note key", { expectedVersion: 0 }],
    ["a note that is not text", { note: 5, expectedVersion: 0 }],
    ["a note over 1000 characters", { note: "x".repeat(1001), expectedVersion: 0 }],
    ["no version", { note: "Hi" }],
    ["a negative version", { note: "Hi", expectedVersion: -1 }],
    ["a fractional version", { note: "Hi", expectedVersion: 1.5 }],
    ["a version that is text", { note: "Hi", expectedVersion: "1" }],
  ])("is 400 for %s, and asks the database nothing", async (_label, payload) => {
    const res = await put(payload);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 400 for a body that is not JSON", async () => {
    expect((await put("{nope")).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("takes exactly 1000 characters", async () => {
    rpcResults.replace_resume_note = { data: point, error: null };
    expect((await put({ note: "x".repeat(1000), expectedVersion: 0 })).status).toBe(200);
  });

  it("is 409 stale when the version moved, for replace and for clear", async () => {
    dbError("replace_resume_note", "QW002");
    const replace = await put({ note: "Late", expectedVersion: 1 });
    expect(replace.status).toBe(409);
    expect(await replace.json()).toMatchObject({ code: "stale" });

    dbError("clear_resume_note", "QW002");
    expect((await put({ note: null, expectedVersion: 1 })).status).toBe(409);
  });

  it("is 404 for another user's project, and 404 for a malformed id", async () => {
    dbError("replace_resume_note", "QW404");
    expect((await put({ note: "Mine now", expectedVersion: 0 })).status).toBe(404);
    rpc.mockClear();
    expect((await put({ note: "x", expectedVersion: 0 }, "nope")).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 401 when signed out", async () => {
    signedIn(null);
    expect((await put({ note: "x", expectedVersion: 0 })).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("never sends a user id, and never passes on a database message", async () => {
    rpcResults.replace_resume_note = { data: point, error: null };
    await put({ note: "Hi", expectedVersion: 0, userId: "someone-else", owner_id: "someone-else" });
    expect(JSON.stringify(rpc.mock.calls[0])).not.toContain("someone-else");

    dbError("replace_resume_note", "23514");
    const res = await put({ note: "Hi", expectedVersion: 0 });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });

  it("does not log the note", async () => {
    const log = vi.spyOn(console, "error");
    dbError("replace_resume_note", "XX000");
    await put({ note: "A private resume note", expectedVersion: 0 });
    expect(JSON.stringify(log.mock.calls)).not.toContain("private resume note");
  });
});
