// The commitments route handlers, with the session and Supabase mocked. What is
// under test is each handler's own work: sign-in, validation, the status for each
// database error, the 409 body, and taking the owner from the session only. The
// functions themselves run against a real database in tests/db/commitments*.test.ts.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getAll } from "@/app/api/commitments/route";
import { POST as activate } from "@/app/api/commitments/activate/route";
import { POST as release } from "@/app/api/commitments/release/route";
import { POST as replace } from "@/app/api/commitments/replace/route";
import { createClient } from "@/libs/supabase/server";

vi.mock("@/libs/supabase/server", () => ({ createClient: vi.fn() }));

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SUB = id(30);
const OTHER = id(31);

type DbError = { code: string; message: string } | null;

const mine = {
  revision: 2,
  primary: { id: SUB, title: "Pilot", questId: id(10), questTitle: "Quest", stageId: id(20), role: "primary" },
  secondary: null as unknown,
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

const post = (body: unknown) =>
  new NextRequest("http://localhost/api/commitments", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const ROUTES = {
  activate: {
    handler: activate,
    fn: "activate_subquest",
    body: { subquestId: SUB, role: "primary", revision: 2 },
  },
  release: {
    handler: release,
    fn: "release_subquest",
    body: { subquestId: SUB, to: "paused", revision: 2, reason: "Break" },
  },
  replace: {
    handler: replace,
    fn: "replace_subquest",
    body: { outgoingId: SUB, incomingId: OTHER, role: "primary", revision: 2, reason: "Better fit" },
  },
} as const;

beforeEach(() => {
  rpcResults = {};
  rpc = vi.fn(async (fn: string) => rpcResults[fn] ?? { data: mine, error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
  signedIn("user-a");
});

describe("GET /api/commitments", () => {
  it("returns the signed-in user's commitments and revision", async () => {
    const res = await getAll();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(mine);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(rpc).toHaveBeenCalledWith("get_commitments");
  });

  it("is 401 when signed out", async () => {
    signedIn(null);
    const res = await getAll();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "unauthorized" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe.each(Object.entries(ROUTES))("POST %s", (_name, { handler, fn, body }) => {
  it("changes commitments and returns the new ones", async () => {
    const res = await handler(post(body));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(mine);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe(fn);
  });

  it("is 401 when signed out, and calls nothing", async () => {
    signedIn(null);
    const res = await handler(post(body));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "unauthorized" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 500, not 401, when sign-in cannot be checked", async () => {
    signedIn(null, { name: "AuthRetryableFetchError", status: 0 });
    expect((await handler(post(body))).status).toBe(500);
  });

  it("is 404 for a missing or unowned project", async () => {
    rpcResults[fn] = { data: null, error: { code: "QW404", message: "subquest_not_found" } };
    const res = await handler(post(body));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found.", code: "not_found" });
  });

  it.each([
    ["stale", "QW002", "stale_revision", "stale"],
    ["capacity", "QW001", "capacity_full", "capacity"],
    ["invalid_state", "QW003", "invalid_state", "invalid_state"],
  ])("is 409 %s, with the current commitments and no other change", async (_n, sqlstate, message, code) => {
    const current = { ...mine, revision: 7 };
    rpc.mockImplementation(async (name: string) =>
      name === "get_commitments"
        ? { data: current, error: null }
        : { data: null, error: { code: sqlstate, message } }
    );

    const res = await handler(post(body));

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json).toMatchObject({ code, commitments: current });
    expect(json.error).toEqual(expect.any(String));
    // Only the change and one read: nothing else was attempted.
    expect(rpc.mock.calls.map((call) => call[0])).toEqual([fn, "get_commitments"]);
  });

  it("is still 409 when the commitments cannot be read afterwards", async () => {
    rpc.mockImplementation(async (name: string) =>
      name === "get_commitments"
        ? { data: null, error: { code: "XX000", message: "down" } }
        : { data: null, error: { code: "QW002", message: "stale_revision" } }
    );
    const res = await handler(post(body));
    expect(res.status).toBe(409);
    expect((await res.json()).commitments).toBeUndefined();
  });

  it("is 400 when the database refuses the input", async () => {
    rpcResults[fn] = { data: null, error: { code: "QW400", message: "invalid_input" } };
    const res = await handler(post(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid" });
  });

  it("never returns what the database says", async () => {
    rpcResults[fn] = { data: null, error: { code: "QW003", message: "Secret quest title" } };
    const text = JSON.stringify(await (await handler(post(body))).json());
    expect(text).not.toContain("Secret");
  });

  it("is 500 for an error it does not know, without its message", async () => {
    rpcResults[fn] = { data: null, error: { code: "XX000", message: "Secret quest title" } };
    const res = await handler(post(body));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("Secret");
  });

  it("is 400 for a body that is not JSON", async () => {
    const res = await handler(post("{nope"));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is 400 for a body that is not an object", async () => {
    expect((await handler(post("[]"))).status).toBe(400);
    expect((await handler(post("null"))).status).toBe(400);
  });

  it.each([
    ["a missing revision", { revision: undefined }, "revision"],
    ["a negative revision", { revision: -1 }, "revision"],
    ["a revision that is not a number", { revision: "2" }, "revision"],
    ["a fractional revision", { revision: 1.5 }, "revision"],
  ])("is 400 for %s, with the field named", async (_n, patch, field) => {
    const res = await handler(post({ ...body, ...patch }));
    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors).toHaveProperty(field);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("ignores an owner id in the body: it never reaches the database", async () => {
    const res = await handler(
      post({ ...body, ownerId: "user-b", owner_id: "user-b", userId: "user-b" })
    );

    expect(res.status).toBe(200);
    const [, args] = rpc.mock.calls[0];
    expect(JSON.stringify(args)).not.toContain("user-b");
    expect(Object.keys(args).sort()).toEqual(
      Object.keys(args)
        .filter((key) => key.startsWith("p_"))
        .sort()
    );
    expect(Object.keys(args)).not.toContain("p_owner_id");
  });
});

describe("activate input", () => {
  it.each([
    ["an unknown role", { role: "tertiary" }, "role"],
    ["a role in another case", { role: "Primary" }, "role"],
    ["a missing role", { role: undefined }, "role"],
    ["an id that is not a uuid", { subquestId: "nope" }, "subquestId"],
    ["a missing id", { subquestId: undefined }, "subquestId"],
  ])("is 400 for %s", async (_n, patch, field) => {
    const res = await activate(post({ ...ROUTES.activate.body, ...patch }));
    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors).toHaveProperty(field);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes the role, the id and the revision to the function", async () => {
    await activate(post({ subquestId: SUB, role: "secondary", revision: 5 }));
    expect(rpc).toHaveBeenCalledWith("activate_subquest", {
      p_subquest_id: SUB,
      p_role: "secondary",
      p_revision: 5,
    });
  });
});

describe("release input", () => {
  it.each([
    ["to active", { to: "active" }],
    ["to backlog", { to: "backlog" }],
    ["without a target", { to: undefined }],
    ["with a reason over 500 characters", { reason: "x".repeat(501) }],
  ])("is 400 %s", async (_n, patch) => {
    const res = await release(post({ ...ROUTES.release.body, ...patch }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("takes a reason of exactly 500 characters, and none", async () => {
    expect((await release(post({ ...ROUTES.release.body, reason: "x".repeat(500) }))).status).toBe(200);
    expect((await release(post({ subquestId: SUB, to: "archived", revision: 2 }))).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith("release_subquest", {
      p_subquest_id: SUB,
      p_to: "archived",
      p_revision: 2,
      p_reason: null,
    });
  });
});

describe("replace input", () => {
  it.each([
    ["an unknown role", { role: "third" }],
    ["a missing outgoing id", { outgoingId: undefined }],
    ["an incoming id that is not a uuid", { incomingId: "nope" }],
    ["a reason over 500 characters", { reason: "x".repeat(501) }],
  ])("is 400 for %s", async (_n, patch) => {
    const res = await replace(post({ ...ROUTES.replace.body, ...patch }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes both ids, the role, the revision and the reason", async () => {
    await replace(post(ROUTES.replace.body));
    expect(rpc).toHaveBeenCalledWith("replace_subquest", {
      p_outgoing_id: SUB,
      p_incoming_id: OTHER,
      p_role: "primary",
      p_revision: 2,
      p_reason: "Better fit",
    });
  });
});
