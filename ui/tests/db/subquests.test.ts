// Subquests, milestones and their completion (B004), run for real in PGlite as
// signed-in users. Ownership, atomicity, idempotence and slot promotion are what
// the API relies on, so nothing here mocks the database.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, ID, actAs, migratedDb, seed, uuid } from "./helpers";

const NOT_FOUND = "P0002";
const CONFLICT = "P0409";
const INVALID = "P0400";
const FOREIGN_KEY = "23503";
const CHECK = "23514";

let db: PGlite;

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

beforeEach(async () => {
  await seed(db);
});

afterAll(() => db.close());

type Result<T> = { rows: T[]; error: { code?: string; message: string } | null };

/** Runs a statement as a signed-in user and returns rows or the error. */
async function as<T extends object = Record<string, unknown>>(
  user: string | null,
  text: string,
  params: unknown[] = [],
  target: PGlite = db
): Promise<Result<T>> {
  await actAs(target, user ? "authenticated" : "anon", user ?? undefined);
  try {
    return { rows: (await target.query<T>(text, params)).rows, error: null };
  } catch (e) {
    const { code, message } = e as { code?: string; message: string };
    return { rows: [], error: { code, message } };
  }
}

/** Reads as the superuser, so assertions see every row. */
async function sql<T extends object>(text: string, params: unknown[] = [], target: PGlite = db) {
  await target.exec("reset role");
  return (await target.query<T>(text, params)).rows;
}

const MILESTONES = [
  { title: "Issue 1", outcomeStatement: "First issue is sent" },
  { title: "Issue 2", outcomeStatement: "Second issue is sent" },
  { title: "Issue 3", outcomeStatement: "Third issue is sent" },
];

const create = (
  user: string | null,
  stageId: string,
  milestones: unknown = MILESTONES,
  title = "Newsletter pilot"
) =>
  as<{ id: string }>(
    user,
    `select public.create_subquest($1, $2, 'Three issues out', 'small', '2020-01-31', 'high', $3::jsonb) as id`,
    [stageId, title, JSON.stringify(milestones)]
  );

const completeMilestone = (user: string | null, id: string, evidence: string | null = null, notes: string | null = null) =>
  as<{ completed_at: string; evidence: string | null; notes: string | null }>(
    user,
    "select * from public.complete_milestone($1, $2, $3)",
    [id, evidence, notes]
  );

const completeSubquest = (
  user: string | null,
  id: string,
  opts: {
    evidence?: string | null;
    notes?: string | null;
    confirm?: boolean;
    explanation?: string | null;
    ack?: string[];
  } = {}
) =>
  as<{ id: string; status: string; completed_at: string; completion_evidence: string | null }>(
    user,
    "select * from public.complete_subquest($1, $2, $3, $4, $5, $6::uuid[])",
    [
      id,
      opts.evidence ?? null,
      opts.notes ?? null,
      opts.confirm ?? false,
      opts.explanation ?? null,
      opts.ack ?? null,
    ]
  );

const milestonesOf = (subquestId: string) =>
  sql<{ id: string; title: string; position: number; completed_at: string | null }>(
    "select id, title, position, completed_at::text from public.milestones where subquest_id = $1 order by position",
    [subquestId]
  );

const subquestRow = async (id: string) =>
  (
    await sql<{ status: string; active_role: string | null; completed_at: string | null }>(
      "select status, active_role, completed_at::text from public.subquests where id = $1",
      [id]
    )
  )[0];

const decisionsOf = (subquestId: string) =>
  sql<{ explanation: string; pending_milestone_ids: string[] }>(
    "select explanation, pending_milestone_ids from public.subquest_decisions where subquest_id = $1",
    [subquestId]
  );

const setRole = (id: string, role: "primary" | "secondary") =>
  sql("update public.subquests set status = 'active', active_role = $2 where id = $1", [id, role]);

/** A new pilot with three pending milestones in stage A1. */
async function pilot() {
  const { rows, error } = await create(A, ID.stageA1);
  expect(error).toBeNull();
  const id = rows[0].id;
  return { id, milestones: await milestonesOf(id) };
}

describe("create_subquest", () => {
  it("saves the pilot as backlog with its milestones in the entered order", async () => {
    const { id, milestones } = await pilot();

    expect(milestones.map((m) => [m.title, m.position])).toEqual([
      ["Issue 1", 0],
      ["Issue 2", 1],
      ["Issue 3", 2],
    ]);
    const [row] = await sql<{
      status: string;
      active_role: string | null;
      quest_id: string;
      stage_id: string;
      owner_id: string;
      effort: string;
    }>("select status, active_role, quest_id, stage_id, owner_id, effort from public.subquests where id = $1", [id]);
    expect(row).toEqual({
      status: "backlog",
      active_role: null,
      quest_id: ID.questA1,
      stage_id: ID.stageA1,
      owner_id: A,
      effort: "small",
    });
  });

  it("takes no slot", async () => {
    await setRole(ID.subquestA1, "primary");
    await setRole(ID.subquestA3, "secondary");
    await pilot();
    expect(await subquestRow(ID.subquestA1)).toMatchObject({ active_role: "primary" });
    const { rows } = await as<{ n: number }>(
      A,
      "select count(*)::int as n from public.subquests where active_role is not null"
    );
    expect(rows[0].n).toBe(2);
  });

  it("rolls everything back when one milestone is invalid", async () => {
    const bad = [MILESTONES[0], { title: "   ", outcomeStatement: "x" }, MILESTONES[2]];
    const { error } = await create(A, ID.stageA1, bad);

    expect(error?.code).toBe(CHECK);
    expect(await sql("select 1 from public.subquests where title = 'Newsletter pilot'")).toEqual([]);
  });

  it.each([
    ["no milestones", []],
    ["21 milestones", Array.from({ length: 21 }, () => MILESTONES[0])],
    ["not an array", { title: "x" }],
    ["a milestone without an outcome", [{ title: "x" }]],
  ])("rejects %s", async (_name, milestones) => {
    expect((await create(A, ID.stageA1, milestones)).error?.code).toBe(INVALID);
  });

  it("accepts 20 milestones", async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({ title: `M${i}`, outcomeStatement: "o" }));
    expect((await create(A, ID.stageA1, twenty)).error).toBeNull();
  });

  it("does not find another user's stage or a missing one", async () => {
    expect((await create(A, ID.stageB1)).error?.code).toBe(NOT_FOUND);
    expect((await create(A, uuid(999))).error?.code).toBe(NOT_FOUND);
  });

  it("takes the quest from the stage", async () => {
    const { rows } = await create(A, ID.stageA3);
    const [row] = await sql<{ quest_id: string }>("select quest_id from public.subquests where id = $1", [rows[0].id]);
    expect(row.quest_id).toBe(ID.questA2);
  });

  it("refuses an archived stage", async () => {
    await sql("update public.quest_stages set archived_at = now() where id = $1", [ID.stageA2]);
    expect((await create(A, ID.stageA2)).error?.code).toBe(CONFLICT);
  });

  it("refuses a signed-out caller and anon", async () => {
    expect((await create(null, ID.stageA1)).error?.message).toMatch(/permission denied/);
    await sql("reset role");
    await actAs(db, "authenticated");
    await expect(
      db.query("select public.create_subquest($1, 't', 'o', null, null, null, $2::jsonb)", [
        ID.stageA1,
        JSON.stringify(MILESTONES),
      ])
    ).rejects.toMatchObject({ code: "28000" });
  });
});

describe("add_milestone", () => {
  it("appends after the last position", async () => {
    const { id } = await pilot();
    const { rows, error } = await as<{ position: number; completed_at: string | null }>(
      A,
      "select * from public.add_milestone($1, ' Issue 4 ', 'Fourth')",
      [id]
    );
    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({ position: 3, completed_at: null });
    expect((await milestonesOf(id)).map((m) => m.title)).toEqual(["Issue 1", "Issue 2", "Issue 3", "Issue 4"]);
  });

  it("does not find another user's subquest", async () => {
    const { error } = await as(B, "select * from public.add_milestone($1, 't', 'o')", [ID.subquestA1]);
    expect(error?.code).toBe(NOT_FOUND);
  });

  it("refuses a completed subquest", async () => {
    const { id, milestones } = await pilot();
    for (const m of milestones) await completeMilestone(A, m.id);
    await completeSubquest(A, id);

    const { error } = await as(A, "select * from public.add_milestone($1, 't', 'o')", [id]);
    expect(error?.code).toBe(CONFLICT);
    expect(await milestonesOf(id)).toHaveLength(3);
  });
});

describe("complete_milestone", () => {
  it("records time, evidence and notes", async () => {
    const { milestones } = await pilot();
    const { rows, error } = await completeMilestone(A, milestones[0].id, " Link: example.com ", "Went well");

    expect(error).toBeNull();
    expect(rows[0].completed_at).toBeTruthy();
    expect(rows[0]).toMatchObject({ evidence: "Link: example.com", notes: "Went well" });
  });

  it("twice, one after the other, returns the first result unchanged", async () => {
    const { milestones } = await pilot();
    const first = await completeMilestone(A, milestones[0].id, "first", "one");
    const second = await completeMilestone(A, milestones[0].id, "second", "two");

    expect(second.error).toBeNull();
    expect(second.rows[0]).toEqual(first.rows[0]);
    const [row] = await sql<{ revision: number }>("select revision from public.milestones where id = $1", [
      milestones[0].id,
    ]);
    expect(row.revision).toBe(2); // created at 1, completed once
  });

  it("twice at the same time leaves one completion", async () => {
    const { milestones } = await pilot();
    await actAs(db, "authenticated", A);
    const run = (evidence: string) =>
      db.query<{ completed_at: string; evidence: string }>(
        "select * from public.complete_milestone($1, $2, null)",
        [milestones[1].id, evidence]
      );
    const [x, y] = await Promise.all([run("x"), run("y")]);

    expect(x.rows[0]).toEqual(y.rows[0]);
    const [row] = await sql<{ evidence: string; revision: number }>(
      "select evidence, revision from public.milestones where id = $1",
      [milestones[1].id]
    );
    expect(row.evidence).toBe(x.rows[0].evidence);
    expect(row.revision).toBe(2);
  });

  it("does not find another user's or a missing milestone", async () => {
    expect((await completeMilestone(B, ID.milestoneA1)).error?.code).toBe(NOT_FOUND);
    expect((await completeMilestone(A, uuid(999))).error?.code).toBe(NOT_FOUND);
    expect((await milestonesOf(ID.subquestA1))[0].completed_at).toBeNull();
  });

  it("refuses a pending milestone of a completed subquest, but returns a completed one", async () => {
    const { id, milestones } = await pilot();
    const done = await completeMilestone(A, milestones[0].id, "kept");
    await completeSubquest(A, id, { confirm: true, explanation: "Enough", ack: [milestones[1].id, milestones[2].id] });

    expect((await completeMilestone(A, milestones[1].id)).error?.code).toBe(CONFLICT);
    expect((await completeMilestone(A, milestones[0].id, "other")).rows[0]).toEqual(done.rows[0]);
  });
});

describe("complete_subquest", () => {
  it("does not complete the subquest when its milestones are all done", async () => {
    const { id, milestones } = await pilot();
    for (const m of milestones) await completeMilestone(A, m.id);

    expect((await subquestRow(id)).status).toBe("backlog");
  });

  it("completes explicitly, keeps evidence and notes, and leaves quest and stage alone", async () => {
    const { id, milestones } = await pilot();
    for (const m of milestones) await completeMilestone(A, m.id, `e-${m.title}`);
    const questBefore = await sql("select * from public.quests where id = $1", [ID.questA1]);
    const stageBefore = await sql("select * from public.quest_stages where id = $1", [ID.stageA1]);

    const { rows, error } = await completeSubquest(A, id, { evidence: "Three sent", notes: "Good" });

    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({ status: "completed", completion_evidence: "Three sent" });
    expect(await decisionsOf(id)).toEqual([]);
    expect(await sql("select * from public.quests where id = $1", [ID.questA1])).toEqual(questBefore);
    expect(await sql("select * from public.quest_stages where id = $1", [ID.stageA1])).toEqual(stageBefore);
    expect((await sql<{ status: string }>("select status from public.quests where id = $1", [ID.questA1]))[0].status).toBe(
      "active"
    );
    const kept = await sql<{ evidence: string }>(
      "select evidence from public.milestones where subquest_id = $1 order by position",
      [id]
    );
    expect(kept.map((m) => m.evidence)).toEqual(["e-Issue 1", "e-Issue 2", "e-Issue 3"]);
  });

  it("lists pending milestones and changes nothing without confirmation", async () => {
    const { id, milestones } = await pilot();
    await completeMilestone(A, milestones[0].id);

    const { error } = await completeSubquest(A, id, { evidence: "e" });

    expect(error).toMatchObject({ code: CONFLICT, message: "incomplete_milestones" });
    expect(await subquestRow(id)).toMatchObject({ status: "backlog", completed_at: null });
    expect(await decisionsOf(id)).toEqual([]);
  });

  it("completes after confirmation, stores the decision and leaves the milestones pending", async () => {
    const { id, milestones } = await pilot();
    await completeMilestone(A, milestones[0].id);
    const pending = [milestones[1].id, milestones[2].id];

    const { rows, error } = await completeSubquest(A, id, {
      confirm: true,
      explanation: "  The third issue is cancelled  ",
      ack: [...pending].reverse(),
    });

    expect(error).toBeNull();
    expect(rows[0].status).toBe("completed");
    expect(await decisionsOf(id)).toEqual([
      { explanation: "The third issue is cancelled", pending_milestone_ids: pending },
    ]);
    expect((await milestonesOf(id)).map((m) => m.completed_at === null)).toEqual([false, true, true]);
  });

  it.each([null, "", "   \n"])("rejects a blank explanation (%j) and changes nothing", async (explanation) => {
    const { id, milestones } = await pilot();
    const { error } = await completeSubquest(A, id, {
      confirm: true,
      explanation,
      ack: milestones.map((m) => m.id),
    });

    expect(error?.code).toBe(INVALID);
    expect(await subquestRow(id)).toMatchObject({ status: "backlog" });
    expect(await decisionsOf(id)).toEqual([]);
  });

  it("conflicts when the acknowledged milestones are not the pending ones", async () => {
    const { id, milestones } = await pilot();
    await completeMilestone(A, milestones[1].id);
    const stale = milestones.map((m) => m.id); // was all three; now two are pending

    for (const ack of [stale, [milestones[0].id], []]) {
      const { error } = await completeSubquest(A, id, { confirm: true, explanation: "why", ack });
      expect(error).toMatchObject({ code: CONFLICT, message: "pending_changed" });
    }
    expect(await subquestRow(id)).toMatchObject({ status: "backlog" });
    expect(await decisionsOf(id)).toEqual([]);
  });

  it("returns the stored result when repeated, with one decision and no second promotion", async () => {
    const { id, milestones } = await pilot();
    const input = { confirm: true, explanation: "first", ack: milestones.map((m) => m.id), evidence: "ev1" };
    await setRole(id, "primary");
    await setRole(ID.subquestA3, "secondary");

    const first = await completeSubquest(A, id, input);
    expect(await subquestRow(ID.subquestA3)).toMatchObject({ active_role: "primary" });
    await setRole(ID.subquestA2, "secondary");

    const second = await completeSubquest(A, id, { ...input, explanation: "second", evidence: "ev2", confirm: false });

    expect(second.error).toBeNull();
    expect(second.rows[0]).toEqual(first.rows[0]);
    expect((await decisionsOf(id)).map((d) => d.explanation)).toEqual(["first"]);
    expect(await subquestRow(ID.subquestA3)).toMatchObject({ active_role: "primary" });
    expect(await subquestRow(ID.subquestA2)).toMatchObject({ active_role: "secondary" });
  });

  it("refuses a completed subquest a second completion with different input", async () => {
    const { id } = await pilot();
    const first = await completeSubquest(A, id, { confirm: true, explanation: "x", ack: (await milestonesOf(id)).map((m) => m.id) });
    const again = await completeSubquest(A, id, { evidence: "different" });

    expect(again.rows[0].completion_evidence).toBeNull();
    expect(again.rows[0].completed_at).toEqual(first.rows[0].completed_at);
  });

  it("does not find another user's or a missing subquest", async () => {
    expect((await completeSubquest(B, ID.subquestA2)).error?.code).toBe(NOT_FOUND);
    expect((await completeSubquest(A, uuid(999))).error?.code).toBe(NOT_FOUND);
    expect(await subquestRow(ID.subquestA2)).toMatchObject({ status: "backlog" });
  });

  it("does not complete a paused or archived subquest", async () => {
    await sql("update public.subquests set status = 'paused' where id = $1", [ID.subquestA2]);
    expect((await completeSubquest(A, ID.subquestA2)).error?.code).toBe(CONFLICT);
  });

  it("rejects an explanation over 2000 characters", async () => {
    const { id, milestones } = await pilot();
    const { error } = await completeSubquest(A, id, {
      confirm: true,
      explanation: "x".repeat(2001),
      ack: milestones.map((m) => m.id),
    });
    expect(error?.code).toBe(CHECK);
    expect(await decisionsOf(id)).toEqual([]);
  });
});

describe("slots on completion", () => {
  it("frees the primary's slot and promotes the secondary from another quest", async () => {
    await setRole(ID.subquestA2, "primary"); // questA1
    await setRole(ID.subquestA3, "secondary"); // questA2

    const { error } = await completeSubquest(A, ID.subquestA2);

    expect(error).toBeNull();
    expect(await subquestRow(ID.subquestA2)).toMatchObject({ status: "completed", active_role: null });
    expect(await subquestRow(ID.subquestA3)).toMatchObject({ status: "active", active_role: "primary" });
  });

  it("frees the slot when there is no secondary", async () => {
    await setRole(ID.subquestA2, "primary");
    await completeSubquest(A, ID.subquestA2);
    const { rows } = await as<{ n: number }>(A, "select count(*)::int as n from public.subquests where active_role is not null");
    expect(rows[0].n).toBe(0);
  });

  it("leaves the primary unchanged when the secondary completes", async () => {
    await setRole(ID.subquestA2, "primary");
    await setRole(ID.subquestA3, "secondary");

    await completeSubquest(A, ID.subquestA3);

    expect(await subquestRow(ID.subquestA2)).toMatchObject({ active_role: "primary" });
    expect(await subquestRow(ID.subquestA3)).toMatchObject({ status: "completed", active_role: null });
  });

  it("changes no slot when a backlog subquest completes", async () => {
    await setRole(ID.subquestA1, "primary");
    await setRole(ID.subquestA3, "secondary");

    await completeSubquest(A, ID.subquestA2);

    expect(await subquestRow(ID.subquestA1)).toMatchObject({ active_role: "primary" });
    expect(await subquestRow(ID.subquestA3)).toMatchObject({ active_role: "secondary" });
  });

  it("never touches another user's slots", async () => {
    await setRole(ID.subquestA2, "primary");
    await setRole(ID.subquestB1, "primary");
    await setRole(ID.subquestB2, "secondary");

    await completeSubquest(A, ID.subquestA2);

    expect(await subquestRow(ID.subquestB2)).toMatchObject({ active_role: "secondary" });
  });

  it("rolls everything back when releasing the slot fails", async () => {
    const other = await migratedDb();
    try {
      await seed(other);
      await sql("update public.subquests set status = 'active', active_role = 'primary' where id = $1", [ID.subquestA2], other);
      await sql("update public.subquests set status = 'active', active_role = 'secondary' where id = $1", [ID.subquestA3], other);
      await sql(
        "create or replace function public.promote_secondary(p_owner uuid) returns uuid language plpgsql as $$ begin raise exception 'boom'; end $$",
        [],
        other
      );

      const { error } = await as(A, "select * from public.complete_subquest($1, null, null, false, null, null)", [ID.subquestA2], other);

      expect(error?.message).toBe("boom");
      const rows = await sql<{ id: string; status: string; active_role: string; completed_at: string | null }>(
        "select id, status, active_role, completed_at::text from public.subquests where id in ($1, $2) order by id",
        [ID.subquestA2, ID.subquestA3],
        other
      );
      expect(rows).toEqual([
        { id: ID.subquestA2, status: "active", active_role: "primary", completed_at: null },
        { id: ID.subquestA3, status: "active", active_role: "secondary", completed_at: null },
      ]);
    } finally {
      await other.close();
    }
  }, 30_000);

  it("keeps the promotion helper away from clients, which could name another user", async () => {
    // B005 replaced release_slot() with an internal promote_secondary(owner).
    expect((await as(A, "select public.promote_secondary($1)", [B])).error?.message).toMatch(
      /permission denied for function/
    );
    expect((await as(A, "select public.release_slot()")).error?.message).toMatch(/does not exist/);
  });
});

describe("ownership", () => {
  // Clients cannot insert directly any more; the foreign keys still guard the
  // functions and any other writer, so these run as the table owner.
  it("rejects a milestone attached to another user's subquest, directly", async () => {
    await expect(
      sql(
        "insert into public.milestones (owner_id, subquest_id, title, outcome, position) values ($1, $2, 't', 'o', 5)",
        [B, ID.subquestA1]
      )
    ).rejects.toMatchObject({ code: FOREIGN_KEY });
    await actAs(db, "authenticated", B);
    await expect(
      db.query(
        "insert into public.milestones (owner_id, subquest_id, title, outcome, position) values ($1, $2, 't', 'o', 5)",
        [B, ID.subquestA1]
      )
    ).rejects.toThrow(/permission denied/);
  });

  it("rejects a milestone attached to a missing subquest", async () => {
    await expect(
      sql(
        "insert into public.milestones (owner_id, subquest_id, title, outcome, position) values ($1, $2, 't', 'o', 5)",
        [A, uuid(999)]
      )
    ).rejects.toMatchObject({ code: FOREIGN_KEY });
  });

  it("rejects a subquest whose stage is in another quest", async () => {
    await expect(
      sql(
        "insert into public.subquests (owner_id, quest_id, stage_id, title, outcome) values ($1, $2, $3, 't', 'o')",
        [A, ID.questA2, ID.stageA1]
      )
    ).rejects.toMatchObject({ code: FOREIGN_KEY });
  });

  it("keeps position unique within a subquest", async () => {
    await expect(
      sql(
        "insert into public.milestones (owner_id, subquest_id, title, outcome, position) values ($1, $2, 't', 'o', 0)",
        [A, ID.subquestA1]
      )
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("holds the completion fields to the status", async () => {
    await expect(
      sql("update public.subquests set status = 'completed' where id = $1", [ID.subquestA2])
    ).rejects.toMatchObject({ code: CHECK });
    await expect(
      sql("update public.subquests set completed_at = now() where id = $1", [ID.subquestA2])
    ).rejects.toMatchObject({ code: CHECK });
  });

  it("hides another user's subquests, milestones and decisions", async () => {
    const { id, milestones } = await pilot();
    await completeSubquest(A, id, { confirm: true, explanation: "why", ack: milestones.map((m) => m.id) });

    for (const table of ["subquests", "milestones", "subquest_decisions"]) {
      const { rows } = await as(B, `select id from public.${table} where owner_id = $1`, [A]);
      expect(rows, table).toEqual([]);
    }
  });

  it("stops another user's functions calls from changing anything", async () => {
    const { id, milestones } = await pilot();

    expect((await completeMilestone(B, milestones[0].id)).error?.code).toBe(NOT_FOUND);
    expect((await completeSubquest(B, id)).error?.code).toBe(NOT_FOUND);
    expect((await as(B, "select * from public.add_milestone($1, 't', 'o')", [id])).error?.code).toBe(NOT_FOUND);
    expect(await milestonesOf(id)).toHaveLength(3);
    expect((await subquestRow(id)).status).toBe("backlog");
  });

  it("lets nobody write decisions directly, not even for their own subquest", async () => {
    await actAs(db, "authenticated", B);
    const insert = (owner: string, subquest: string) =>
      db.query(
        "insert into public.subquest_decisions (owner_id, subquest_id, explanation, pending_milestone_ids) values ($1, $2, 'x', '{}')",
        [owner, subquest]
      );
    await expect(insert(A, ID.subquestA1)).rejects.toThrow(/permission denied/);
    await expect(insert(B, ID.subquestB1)).rejects.toThrow(/permission denied/);
  });

  it("denies direct client writes that would skip the completion functions", async () => {
    const { id, milestones } = await pilot();
    await actAs(db, "authenticated", A);
    for (const [statement, params] of [
      [
        "update public.subquests set status = 'completed', completed_at = now(), active_role = null where id = $1",
        [id],
      ],
      ["update public.subquests set status = 'active', active_role = 'primary' where id = $1", [id]],
      ["update public.subquests set completion_notes = 'x' where id = $1", [id]],
      ["delete from public.subquests where id = $1", [id]],
      [
        "update public.milestones set completed_at = now(), evidence = 'x', notes = 'y' where id = $1",
        [milestones[0].id],
      ],
      ["update public.milestones set position = 9 where id = $1", [milestones[0].id]],
      ["delete from public.milestones where id = $1", [milestones[0].id]],
      [
        "insert into public.milestones (owner_id, subquest_id, title, outcome, position) values ($2, $1, 't', 'o', 9)",
        [id, A],
      ],
    ] as [string, unknown[]][]) {
      await expect(db.query(statement, params), statement).rejects.toThrow(/permission denied/);
    }
  });

  it("denies a direct milestone insert into a completed subquest", async () => {
    const { id, milestones } = await pilot();
    for (const m of milestones) expect((await completeMilestone(A, m.id)).error).toBeNull();
    expect((await completeSubquest(A, id)).error).toBeNull();
    await actAs(db, "authenticated", A);
    await expect(
      db.query(
        "insert into public.milestones (owner_id, subquest_id, title, outcome, position) values ($1, $2, 't', 'o', 9)",
        [A, id]
      )
    ).rejects.toThrow(/permission denied/);
  });

  it("makes decisions append-only for clients", async () => {
    await actAs(db, "authenticated", A);
    for (const statement of [
      "update public.subquest_decisions set explanation = 'x'",
      "delete from public.subquest_decisions",
      "truncate public.subquest_decisions",
    ]) {
      await expect(db.query(statement), statement).rejects.toThrow(/permission denied/);
    }
  });

  it("denies anon the tables and every function", async () => {
    await actAs(db, "anon");
    await expect(db.query("select * from public.subquest_decisions")).rejects.toThrow(/permission denied/);
    for (const call of [
      "select public.activate_subquest(null, 'primary', 0)",
      "select public.release_subquest(null, 'paused', 0, null)",
      "select public.replace_subquest(null, null, 'primary', 0, null)",
      "select public.get_commitments()",
      "select public.create_subquest(null, 't', 'o', null, null, null, '[]')",
      "select public.add_milestone(null, 't', 'o')",
      "select public.complete_milestone(null, null, null)",
      "select public.complete_subquest(null, null, null, false, null, null)",
    ]) {
      await expect(db.query(call), call).rejects.toThrow(/permission denied for function/);
    }
  });
});
