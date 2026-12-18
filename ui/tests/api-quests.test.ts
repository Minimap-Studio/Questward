import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as list, POST as create } from "@/app/api/quests/route";
import { GET as show } from "@/app/api/quests/[id]/route";
import { createClient } from "@/libs/supabase/server";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const QUEST_A = "11111111-1111-4111-8111-111111111111";
const MISSING = "22222222-2222-4222-8222-222222222222";

type Row = { id: string; owner_id: string; title: string; created_at: string };

let rows: Row[];
let from: ReturnType<typeof vi.fn>;
let failure: { code: string; message: string } | null;

// Just enough of the query builder, without RLS, so the handlers' own
// ownership filters are what is under test.
function query() {
  let result = [...rows];
  const pick = ({ id, title, created_at }: Row) => ({ id, title, created_at });
  const respond = (data: unknown): { data: unknown; error: unknown } => ({
    data: failure ? undefined : data,
    error: failure,
  });
  const builder = {
    select: () => builder,
    eq: (column: keyof Row, value: string) => {
      result = result.filter((row) => row[column] === value);
      return builder;
    },
    order: async () => respond(result.map(pick)),
    maybeSingle: async () => respond(result[0] ? pick(result[0]) : null),
    insert: (values: { owner_id: string; title: string }) => {
      const row = { id: MISSING, created_at: "2026-12-14", ...values };
      rows.push(row);
      result = [row];
      return builder;
    },
    single: async () => respond(pick(result[0])),
  };
  return builder;
}

function signedIn(userId: string | null, error: unknown = null) {
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({
        data: { user: userId ? { id: userId } : null },
        error,
      }),
    },
    from,
  } as never);
}

const post = (body: string) =>
  create(
    new NextRequest("http://localhost/api/quests", { method: "POST", body })
  );

const get = (id: string) =>
  show(new NextRequest(`http://localhost/api/quests/${id}`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  rows = [
    { id: QUEST_A, owner_id: A, title: "A's quest", created_at: "2026-12-13" },
  ];
  failure = null;
  from = vi.fn(query);
});

describe.each([
  ["no session", null],
  ["an expired token", { name: "AuthApiError", code: "bad_jwt" }],
  ["a forged token", { name: "AuthApiError", status: 403 }],
])("with %s", (_name, error) => {
  it.each([
    ["GET /api/quests", () => list()],
    ["POST /api/quests", () => post('{"title":"x"}')],
    ["GET /api/quests/{id}", () => get(QUEST_A)],
  ])("%s returns 401 without querying", async (_route, call) => {
    // A user object alongside an error must not be trusted either.
    signedIn(error ? A : null, error);

    const res = await call();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(from).not.toHaveBeenCalled();
    expect(rows).toHaveLength(1);
  });
});

describe("when Supabase Auth is unreachable", () => {
  it.each([
    ["GET /api/quests", () => list()],
    ["POST /api/quests", () => post('{"title":"x"}')],
    ["GET /api/quests/{id}", () => get(QUEST_A)],
  ])("%s returns 500 without querying", async (_route, call) => {
    signedIn(null, { name: "AuthRetryableFetchError", status: 503 });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await call();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong" });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(from).not.toHaveBeenCalled();
    expect(rows).toHaveLength(1);
  });
});

describe("signed in", () => {
  it("lists and shows the owner's quests", async () => {
    signedIn(A);
    const quest = {
      id: QUEST_A,
      title: "A's quest",
      created_at: "2026-12-13",
    };

    const listed = await list();
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("private, no-store");
    expect(await listed.json()).toEqual({ quests: [quest] });

    const shown = await get(QUEST_A);
    expect(shown.status).toBe(200);
    expect(await shown.json()).toEqual({ quest });
  });

  it("creates a quest owned by the session user", async () => {
    signedIn(B);

    const res = await post('{"title":"  Learn to sail  "}');

    expect(res.status).toBe(201);
    expect((await res.json()).quest.title).toBe("Learn to sail");
    expect(rows[1].owner_id).toBe(B);
  });

  it("accepts 200 characters, counting an emoji as one", async () => {
    signedIn(A);

    const res = await post(JSON.stringify({ title: "🧭".repeat(200) }));

    expect(res.status).toBe(201);
  });

  it("answers another user's id exactly like a nonexistent one", async () => {
    signedIn(B);

    const others = await get(QUEST_A);
    const missing = await get(MISSING);

    expect(others.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await others.text()).toBe(await missing.text());
    expect(await (await list()).json()).toEqual({ quests: [] });
  });

  it.each([
    ["malformed JSON", "{"],
    ["a non-object", "null"],
    ["a missing title", "{}"],
    ["an empty title", '{"title":""}'],
    ["a blank title", '{"title":"   "}'],
    ["a long title", JSON.stringify({ title: "x".repeat(201) })],
    ["a NUL character", JSON.stringify({ title: "a\u0000" })],
    ["a submitted owner", JSON.stringify({ title: "x", owner_id: A })],
  ])("returns 400 for %s and writes nothing", async (_name, body) => {
    signedIn(B);

    const res = await post(body);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toEqual(expect.any(String));
    expect(rows).toHaveLength(1);
  });

  it("returns 400 for a non-UUID id without querying", async () => {
    signedIn(A);

    const res = await get("1 or 1=1");

    expect(res.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it("returns 500 without database details or logged content", async () => {
    signedIn(A);
    failure = { code: "XX000", message: "row (secret title) broke" };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await post('{"title":"secret title"}');

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong" });
    expect(log.mock.calls.flat().join(" ")).not.toContain("secret");
  });
});
