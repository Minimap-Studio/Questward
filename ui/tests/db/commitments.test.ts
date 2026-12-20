// One primary and one secondary per user (B005), run for real in PGlite as
// signed-in users. The two-connection race is in commitments-race.test.ts: PGlite
// has one connection, so it cannot show concurrency.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, ID, actAs, migratedDb, seed, uuid } from "./helpers";

const CAPACITY = "QW001";
const STALE = "QW002";
const INVALID_STATE = "QW003";
const NOT_FOUND = "QW404";
const INVALID_INPUT = "QW400";

let db: PGlite;

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

beforeEach(async () => {
  await seed(db);
});

afterAll(() => db.close());

type Result<T> = { rows: T[]; error: { code?: string; message: string } | null };
type Item = { id: string; title: string; questId: string; questTitle: string; role: string };
type Commitments = { revision: number; primary: Item | null; secondary: Item | null };

async function as<T extends object = Record<string, unknown>>(
  user: string | null,
  text: string,
  params: unknown[] = []
): Promise<Result<T>> {
  await actAs(db, user ? "authenticated" : "anon", user ?? undefined);
  try {
    return { rows: (await db.query<T>(text, params)).rows, error: null };
  } catch (e) {
    const { code, message } = e as { code?: string; message: string };
    return { rows: [], error: { code, message } };
  }
}

async function sql<T extends object>(text: string, params: unknown[] = []) {
  await db.exec("reset role");
  return (await db.query<T>(text, params)).rows;
}

const call = (user: string | null, text: string, params: unknown[]) =>
  as<{ r: Commitments }>(user, text, params);

const activate = (user: string | null, id: string | null, role: string | null, revision: number | null) =>
  call(user, "select public.activate_subquest($1, $2, $3) as r", [id, role, revision]);

const release = (
  user: string | null,
  id: string | null,
  to: string | null,
  revision: number | null,
  reason: string | null = null
) => call(user, "select public.release_subquest($1, $2, $3, $4) as r", [id, to, revision, reason]);

const replace = (
  user: string | null,
  outgoing: string | null,
  incoming: string | null,
  role: string | null,
  revision: number | null,
  reason: string | null = null
) =>
  call(user, "select public.replace_subquest($1, $2, $3, $4, $5) as r", [
    outgoing,
    incoming,
    role,
    revision,
    reason,
  ]);

const commitments = async (user: string) =>
  (await call(user, "select public.get_commitments() as r", [])).rows[0].r;

/** Every subquest's status and role, plus the revision and event count: all that can change. */
async function snapshot() {
  const subquests = await sql(
    "select id, status, active_role, revision from public.subquests order by id"
  );
  const state = await sql(
    "select owner_id, revision::int as revision from public.commitment_state order by owner_id"
  );
  const events = await sql("select id from public.decision_events order by id");
  return { subquests, state, events };
}

const roleOf = async (id: string) =>
  (
    await sql<{ status: string; active_role: string | null }>(
      "select status, active_role from public.subquests where id = $1",
      [id]
    )
  )[0];

const events = () =>
  sql<{
    type: string;
    subquest_id: string;
    other_subquest_id: string | null;
    role: string | null;
    promoted_subquest_id: string | null;
    reason: string | null;
  }>(
    `select type, subquest_id, other_subquest_id, role, promoted_subquest_id, reason
     from public.decision_events order by created_at, id`
  );

/** Primary A1 (quest 1) and secondary A3 (quest 2), at revision 2. */
async function full() {
  expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();
  expect((await activate(A, ID.subquestA3, "secondary", 1)).error).toBeNull();
}

describe("activating", () => {
  it("starts empty, at revision 0", async () => {
    expect(await commitments(A)).toEqual({ revision: 0, primary: null, secondary: null });
  });

  it("counts projects from two quests against the same limit", async () => {
    const first = await activate(A, ID.subquestA1, "primary", 0);
    const second = await activate(A, ID.subquestA3, "secondary", 1);

    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(second.rows[0].r).toMatchObject({
      revision: 2,
      primary: { id: ID.subquestA1, questId: ID.questA1, questTitle: "A quest one", role: "primary" },
      secondary: { id: ID.subquestA3, questId: ID.questA2, questTitle: "A quest two", role: "secondary" },
    });
  });

  it("refuses a third, with nothing changed", async () => {
    await full();
    const before = await snapshot();

    for (const role of ["primary", "secondary"]) {
      const { error } = await activate(A, ID.subquestA2, role, 2);
      expect(error).toMatchObject({ code: CAPACITY });
    }

    expect(await snapshot()).toEqual(before);
    expect((await commitments(A)).revision).toBe(2);
  });

  it("refuses a primary when the primary is taken, even with a free secondary", async () => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();
    const before = await snapshot();

    expect((await activate(A, ID.subquestA2, "primary", 1)).error?.code).toBe(CAPACITY);
    expect(await snapshot()).toEqual(before);
  });

  it("makes the first active project primary: a secondary with no primary changes nothing", async () => {
    const before = await snapshot();

    const { error } = await activate(A, ID.subquestA1, "secondary", 0);

    expect(error).toMatchObject({ code: INVALID_STATE, message: "primary_required" });
    expect(await snapshot()).toEqual(before);
    expect(await events()).toEqual([]);
  });

  it("activates a paused subquest, and writes an activated event", async () => {
    await sqlPause(ID.subquestA2);

    const { error } = await activate(A, ID.subquestA2, "primary", 0);

    expect(error).toBeNull();
    expect(await events()).toEqual([
      {
        type: "activated",
        subquest_id: ID.subquestA2,
        other_subquest_id: null,
        role: "primary",
        promoted_subquest_id: null,
        reason: null,
      },
    ]);
  });

  it.each(["active", "completed", "archived"])("does not activate a %s subquest", async (status) => {
    const set =
      status === "active"
        ? "status = 'active', active_role = 'primary'"
        : status === "completed"
          ? "status = 'completed', completed_at = now()"
          : "status = 'archived'";
    await sql(`update public.subquests set ${set} where id = $1`, [ID.subquestA2]);
    const before = await snapshot();

    const { error } = await activate(A, ID.subquestA2, "secondary", 0);

    expect(error?.code).toBe(INVALID_STATE);
    expect(await snapshot()).toEqual(before);
  });

  it("refuses a stale revision", async () => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();
    const before = await snapshot();

    for (const revision of [0, 5]) {
      expect((await activate(A, ID.subquestA3, "secondary", revision)).error?.code).toBe(STALE);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("does not find another user's or a missing subquest, and changes nothing", async () => {
    const before = await snapshot();

    expect((await activate(A, ID.subquestB1, "primary", 0)).error?.code).toBe(NOT_FOUND);
    expect((await activate(B, ID.subquestA1, "primary", 0)).error?.code).toBe(NOT_FOUND);
    expect((await activate(A, uuid(999), "primary", 0)).error?.code).toBe(NOT_FOUND);

    expect(await snapshot()).toEqual(before);
  });

  it.each([
    ["an unknown role", "tertiary", 0],
    ["a role in another case", "Primary", 0],
    ["no role", null, 0],
    ["no revision", "primary", null],
    ["a negative revision", "primary", -1],
  ])("rejects %s", async (_name, role, revision) => {
    const before = await snapshot();
    expect((await activate(A, ID.subquestA1, role, revision)).error?.code).toBe(INVALID_INPUT);
    expect(await snapshot()).toEqual(before);
  });

  it("is refused when signed out", async () => {
    expect((await activate(null, ID.subquestA1, "primary", 0)).error?.message).toMatch(
      /permission denied for function/
    );
  });
});

const sqlPause = (id: string) =>
  sql("update public.subquests set status = 'paused' where id = $1", [id]);

describe("releasing", () => {
  it("promotes a remaining secondary when the primary is paused", async () => {
    await full();

    const { rows, error } = await release(A, ID.subquestA1, "paused", 2, "Taking a break");

    expect(error).toBeNull();
    expect(rows[0].r).toMatchObject({
      revision: 3,
      primary: { id: ID.subquestA3, role: "primary" },
      secondary: null,
    });
    expect(await roleOf(ID.subquestA1)).toEqual({ status: "paused", active_role: null });
    expect((await events()).at(-1)).toEqual({
      type: "paused",
      subquest_id: ID.subquestA1,
      other_subquest_id: null,
      role: "primary",
      promoted_subquest_id: ID.subquestA3,
      reason: "Taking a break",
    });
  });

  it.each(["completed", "archived"])("promotes the secondary when the primary is %s", async (to) => {
    // A2 has no milestones, so it can complete.
    expect((await activate(A, ID.subquestA2, "primary", 0)).error).toBeNull();
    expect((await activate(A, ID.subquestA3, "secondary", 1)).error).toBeNull();

    const { rows, error } = await release(A, ID.subquestA2, to, 2);

    expect(error).toBeNull();
    expect(rows[0].r.primary?.id).toBe(ID.subquestA3);
    expect(await roleOf(ID.subquestA2)).toEqual({ status: to, active_role: null });
  });

  it("leaves the primary alone when the secondary is released", async () => {
    await full();

    const { rows, error } = await release(A, ID.subquestA3, "paused", 2);

    expect(error).toBeNull();
    expect(rows[0].r).toMatchObject({ primary: { id: ID.subquestA1 }, secondary: null });
    expect((await events()).at(-1)).toMatchObject({ role: "secondary", promoted_subquest_id: null });
  });

  it("leaves zero active when the only project is released, and never fills the slot", async () => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();

    const { rows, error } = await release(A, ID.subquestA1, "paused", 1);

    expect(error).toBeNull();
    expect(rows[0].r).toMatchObject({ revision: 2, primary: null, secondary: null });
    const active = await sql("select id from public.subquests where status = 'active'");
    expect(active).toEqual([]);
  });

  it("refuses to complete a subquest that still has pending milestones", async () => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull(); // has milestoneA1
    const before = await snapshot();

    const { error } = await release(A, ID.subquestA1, "completed", 1);

    expect(error).toMatchObject({ code: INVALID_STATE, message: "incomplete_milestones" });
    expect(await snapshot()).toEqual(before);
  });

  it.each([["backlog"], ["paused"], ["completed"]])("refuses a %s subquest", async (status) => {
    const set = status === "completed" ? "status = 'completed', completed_at = now()" : `status = '${status}'`;
    await sql(`update public.subquests set ${set} where id = $1`, [ID.subquestA2]);
    const before = await snapshot();

    expect((await release(A, ID.subquestA2, "paused", 0)).error?.code).toBe(INVALID_STATE);
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    ["to active", "active", null],
    ["to backlog", "backlog", null],
    ["to nothing", null, null],
    ["a reason over 500 characters", "paused", "x".repeat(501)],
  ])("rejects %s", async (_name, to, reason) => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();
    const before = await snapshot();

    expect((await release(A, ID.subquestA1, to, 1, reason)).error?.code).toBe(INVALID_INPUT);
    expect(await snapshot()).toEqual(before);
  });

  it("refuses a stale revision, another user's id and a missing id", async () => {
    await full();
    const before = await snapshot();

    expect((await release(A, ID.subquestA1, "paused", 1)).error?.code).toBe(STALE);
    expect((await release(B, ID.subquestA1, "paused", 0)).error?.code).toBe(NOT_FOUND);
    expect((await release(A, uuid(999), "paused", 2)).error?.code).toBe(NOT_FOUND);

    expect(await snapshot()).toEqual(before);
  });

  it("stores a blank reason as none", async () => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();
    expect((await release(A, ID.subquestA1, "paused", 1, "  \n ")).error).toBeNull();
    expect((await events()).at(-1)?.reason).toBeNull();
  });

  it("never touches another user's commitments", async () => {
    expect((await activate(B, ID.subquestB1, "primary", 0)).error).toBeNull();
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();

    expect((await release(A, ID.subquestA1, "paused", 1)).error).toBeNull();

    expect(await commitments(B)).toMatchObject({ revision: 1, primary: { id: ID.subquestB1 } });
  });
});

describe("replacing", () => {
  const states = async () => ({
    a1: await roleOf(ID.subquestA1),
    a2: await roleOf(ID.subquestA2),
    a3: await roleOf(ID.subquestA3),
  });

  it.each([
    // [outgoing, role for the incoming A2, A1, A2, A3 afterwards]
    ["primary", "primary", "paused/-", "active/primary", "active/secondary"],
    ["primary", "secondary", "paused/-", "active/secondary", "active/primary"],
    ["secondary", "secondary", "active/primary", "active/secondary", "paused/-"],
    ["secondary", "primary", "active/secondary", "active/primary", "paused/-"],
  ])("replaces the %s with the incoming one as %s", async (which, role, a1, a2, a3) => {
    await full(); // A1 primary, A3 secondary
    const outgoing = which === "primary" ? ID.subquestA1 : ID.subquestA3;

    const { rows, error } = await replace(A, outgoing, ID.subquestA2, role, 2, "Changed my mind");

    expect(error).toBeNull();
    expect(rows[0].r.revision).toBe(3);
    const shown = (s: { status: string; active_role: string | null }) =>
      `${s.status}/${s.active_role ?? "-"}`;
    const now = await states();
    expect([shown(now.a1), shown(now.a2), shown(now.a3)]).toEqual([a1, a2, a3]);

    const event = (await events()).at(-1);
    expect(event).toMatchObject({
      type: "replaced",
      subquest_id: ID.subquestA2,
      other_subquest_id: outgoing,
      role,
      reason: "Changed my mind",
    });
  });

  it("names the promoted project when the other one becomes primary", async () => {
    await full();
    expect((await replace(A, ID.subquestA1, ID.subquestA2, "secondary", 2)).error).toBeNull();
    expect((await events()).at(-1)?.promoted_subquest_id).toBe(ID.subquestA3);
  });

  it("replaces the only active project as primary", async () => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();

    const { rows, error } = await replace(A, ID.subquestA1, ID.subquestA2, "primary", 1);

    expect(error).toBeNull();
    expect(rows[0].r).toMatchObject({ primary: { id: ID.subquestA2 }, secondary: null });
  });

  it("does not make the replacement a secondary when nothing else is active", async () => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();
    const before = await snapshot();

    const { error } = await replace(A, ID.subquestA1, ID.subquestA2, "secondary", 1);

    expect(error).toMatchObject({ code: INVALID_STATE, message: "primary_required" });
    expect(await snapshot()).toEqual(before);
  });

  it("takes a paused incoming project", async () => {
    await full();
    await sqlPause(ID.subquestA2);
    expect((await replace(A, ID.subquestA3, ID.subquestA2, "secondary", 2)).error).toBeNull();
  });

  it.each([
    ["a stale revision", STALE, (o: string, i: string) => replace(A, o, i, "primary", 1)],
    ["an incoming project that is active", INVALID_STATE, (o: string) => replace(A, o, ID.subquestA3, "primary", 2)],
    ["an outgoing project that is not active", INVALID_STATE, (_o: string, i: string) => replace(A, i, i === ID.subquestA2 ? ID.subquestA1 : i, "primary", 2)],
    ["the same project twice", INVALID_INPUT, (o: string) => replace(A, o, o, "primary", 2)],
    ["an unknown role", INVALID_INPUT, (o: string, i: string) => replace(A, o, i, "third", 2)],
    ["another user's incoming project", NOT_FOUND, (o: string) => replace(A, o, ID.subquestB1, "primary", 2)],
    ["another user's outgoing project", NOT_FOUND, (_o: string, i: string) => replace(A, ID.subquestB1, i, "primary", 2)],
    ["a missing incoming project", NOT_FOUND, (o: string) => replace(A, o, uuid(999), "primary", 2)],
    ["a reason over 500 characters", INVALID_INPUT, (o: string, i: string) => replace(A, o, i, "primary", 2, "x".repeat(501))],
  ])("leaves both records, the revision and the events unchanged for %s", async (_name, code, run) => {
    await full();
    const before = await snapshot();
    const eventsBefore = await events();

    const { error } = await run(ID.subquestA1, ID.subquestA2);

    expect(error?.code).toBe(code);
    expect(await snapshot()).toEqual(before);
    expect(await events()).toEqual(eventsBefore);
  });
});

describe("rolling back", () => {
  const failEvents = async (on: boolean) => {
    await db.exec("reset role");
    await db.exec("drop trigger if exists fail_events on public.decision_events");
    if (on) {
      await db.exec(`
        create or replace function public.fail_events() returns trigger language plpgsql as
          $$ begin raise exception 'event insert failed'; end $$;
        create trigger fail_events before insert on public.decision_events
          for each row execute function public.fail_events();`);
    }
  };

  it.each([
    ["activate", () => activate(A, ID.subquestA2, "primary", 0)],
    ["release", () => release(A, ID.subquestA1, "paused", 1)],
    ["replace", () => replace(A, ID.subquestA1, ID.subquestA2, "primary", 1)],
  ])("undoes %s completely when the event cannot be written", async (name, run) => {
    // For release and replace, A1 is the active primary at revision 1.
    if (name !== "activate") expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();
    const before = await snapshot();
    await failEvents(true);
    try {
      const { error } = await run();
      expect(error?.message).toBe("event insert failed");
    } finally {
      await failEvents(false);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("undoes a completion when the event cannot be written", async () => {
    expect((await activate(A, ID.subquestA2, "primary", 0)).error).toBeNull();
    const before = await snapshot();
    await failEvents(true);
    try {
      const { error } = await as(A, "select * from public.complete_subquest($1, null, null, false, null, null)", [
        ID.subquestA2,
      ]);
      expect(error?.message).toBe("event insert failed");
    } finally {
      await failEvents(false);
    }
    expect(await snapshot()).toEqual(before);
  });
});

describe("completing", () => {
  it("promotes the secondary, logs it and makes an old revision stale", async () => {
    expect((await activate(A, ID.subquestA2, "primary", 0)).error).toBeNull();
    expect((await activate(A, ID.subquestA3, "secondary", 1)).error).toBeNull();

    const done = await as(A, "select * from public.complete_subquest($1, null, null, false, null, null)", [
      ID.subquestA2,
    ]);

    expect(done.error).toBeNull();
    expect(await roleOf(ID.subquestA3)).toEqual({ status: "active", active_role: "primary" });
    expect((await events()).at(-1)).toMatchObject({
      type: "completed",
      subquest_id: ID.subquestA2,
      role: "primary",
      promoted_subquest_id: ID.subquestA3,
    });
    expect((await commitments(A)).revision).toBe(3);
    // A second tab that still holds revision 2 must look again.
    expect((await activate(A, ID.subquestA1, "secondary", 2)).error?.code).toBe(STALE);
  });

  it("does not move the revision when a backlog subquest completes", async () => {
    expect((await as(A, "select * from public.complete_subquest($1, null, null, false, null, null)", [ID.subquestA2])).error).toBeNull();
    expect((await commitments(A)).revision).toBe(0);
    expect(await events()).toEqual([]);
  });
});

describe("quests and deletes", () => {
  it("archiving a quest pauses its active projects and promotes a secondary from another quest", async () => {
    // Primary in quest 1, secondary in quest 2.
    await full();

    await as(A, "update public.quests set status = 'archived' where id = $1", [ID.questA1]);

    expect(await roleOf(ID.subquestA1)).toEqual({ status: "paused", active_role: null });
    expect(await roleOf(ID.subquestA3)).toEqual({ status: "active", active_role: "primary" });
    expect(await commitments(A)).toMatchObject({ revision: 3, primary: { id: ID.subquestA3 }, secondary: null });
    expect((await events()).at(-1)).toMatchObject({
      type: "paused",
      subquest_id: ID.subquestA1,
      promoted_subquest_id: ID.subquestA3,
    });
  });

  it("archiving a quest that holds both roles leaves none", async () => {
    expect((await activate(A, ID.subquestA1, "primary", 0)).error).toBeNull();
    expect((await activate(A, ID.subquestA2, "secondary", 1)).error).toBeNull();

    await as(A, "update public.quests set status = 'archived' where id = $1", [ID.questA1]);

    expect(await commitments(A)).toMatchObject({ primary: null, secondary: null });
    expect(await roleOf(ID.subquestA2)).toEqual({ status: "paused", active_role: null });
  });

  it("archiving a quest without active projects changes no revision", async () => {
    await full();
    await as(A, "update public.quests set status = 'archived' where id = $1", [ID.questB1]);
    await as(B, "update public.quests set status = 'archived' where id = $1", [ID.questB1]);
    expect((await commitments(A)).revision).toBe(2);
  });

  it("deleting a quest promotes a secondary from another quest", async () => {
    await full();

    const { error } = await as(A, "delete from public.quests where id = $1", [ID.questA1]);

    expect(error).toBeNull();
    expect(await commitments(A)).toMatchObject({ revision: 3, primary: { id: ID.subquestA3 }, secondary: null });
  });

  it("deleting a subquest promotes the secondary", async () => {
    await full();

    await sql("delete from public.subquests where id = $1", [ID.subquestA1]);

    expect(await commitments(A)).toMatchObject({ primary: { id: ID.subquestA3 }, secondary: null });
  });

  it("deleting the secondary leaves the primary", async () => {
    await full();
    await sql("delete from public.subquests where id = $1", [ID.subquestA3]);
    expect(await commitments(A)).toMatchObject({ primary: { id: ID.subquestA1 }, secondary: null });
  });

  it("deleting a user, with their quests and projects, still works", async () => {
    await full();
    await sql("delete from auth.users where id = $1", [A]);
    expect(await sql("select 1 from public.subquests where owner_id = $1", [A])).toEqual([]);
    expect(await sql("select 1 from public.commitment_state where owner_id = $1", [A])).toEqual([]);
  });

  it("never leaves a secondary without a primary at commit", async () => {
    await full();

    // Pausing only the primary, by any writer, is refused when the transaction ends.
    await expect(
      sql("update public.subquests set status = 'paused', active_role = null where id = $1", [ID.subquestA1])
    ).rejects.toMatchObject({ code: INVALID_STATE, message: "secondary_without_primary" });
    expect(await roleOf(ID.subquestA1)).toEqual({ status: "active", active_role: "primary" });

    // A lone secondary, too.
    await expect(
      sql("update public.subquests set status = 'active', active_role = 'secondary' where id = $1", [ID.subquestB2])
    ).rejects.toMatchObject({ code: INVALID_STATE });
  });

  it("allows both changes in one transaction", async () => {
    await full();
    await db.exec("reset role");
    await db.exec(`
      begin;
      update public.subquests set status = 'paused', active_role = null where id = '${ID.subquestA1}';
      update public.subquests set active_role = 'primary' where id = '${ID.subquestA3}';
      commit;`);
    expect(await roleOf(ID.subquestA3)).toEqual({ status: "active", active_role: "primary" });
  });
});

describe("what clients can do", () => {
  it.each([
    ["update status", "update public.subquests set status = 'active', active_role = 'primary' where id = $1"],
    ["update active_role", "update public.subquests set active_role = 'primary' where id = $1"],
    ["insert an active subquest", "insert into public.subquests (owner_id, quest_id, stage_id, title, outcome, status, active_role) select owner_id, quest_id, stage_id, 'x', 'y', 'active', 'primary' from public.subquests where id = $1"],
    ["delete a subquest", "delete from public.subquests where id = $1"],
    ["change the revision", "update public.commitment_state set revision = 0 where owner_id = $1"],
    ["write an event", "insert into public.decision_events (owner_id, type, subquest_id) values ($1, 'activated', $1)"],
    ["edit an event", "update public.decision_events set reason = 'x' where owner_id = $1"],
    ["delete an event", "delete from public.decision_events where owner_id = $1"],
  ])("cannot %s", async (_name, statement) => {
    await full();
    const before = await snapshot();
    const param = statement.includes("commitment_state") || statement.includes("decision_events") ? A : ID.subquestA2;

    const { error } = await as(A, statement, [param]);

    expect(error?.message).toMatch(/permission denied/);
    expect(await snapshot()).toEqual(before);
  });

  it("can read its own state and events, and not another user's", async () => {
    await full();
    expect((await as(A, "select owner_id from public.decision_events")).rows).toHaveLength(2);
    expect((await as(A, "select owner_id from public.commitment_state")).rows).toHaveLength(1);
    expect((await as(B, "select owner_id from public.decision_events")).rows).toEqual([]);
    expect((await as(B, "select owner_id from public.commitment_state")).rows).toEqual([]);
    expect((await as(null, "select 1 from public.decision_events")).error?.message).toMatch(/permission denied/);
  });

  it("cannot call the internal helpers", async () => {
    for (const call of [
      "select public.lock_commitments($1)",
      "select public.bump_commitments($1)",
      "select public.promote_secondary($1)",
      "select public.commitments_json($1)",
      "select public.log_decision($1, 'activated', $1, null, null, null, null)",
    ]) {
      expect((await as(A, call, [B])).error?.message, call).toMatch(/permission denied for function/);
    }
  });

  it("only has the two roles", async () => {
    await expect(
      sql("update public.subquests set status = 'active', active_role = 'half' where id = $1", [ID.subquestA1])
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql("insert into public.decision_events (owner_id, type, subquest_id, role) values ($1, 'activated', $2, 'half')", [A, ID.subquestA1])
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("allows a role only for an active subquest", async () => {
    for (const status of ["backlog", "paused", "completed", "archived"]) {
      await expect(
        sql(`update public.subquests set status = '${status}', active_role = 'primary' where id = $1`, [ID.subquestA1]),
        status
      ).rejects.toMatchObject({ code: "23514" });
    }
  });
});
