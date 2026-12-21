// Supporting routines and practice (B010), run for real in PGlite as signed-in
// users: planned minutes, warn-only budgets, ownership, revisions, routines staying
// with the cycle they were made on, and practice that never pretends to be a full
// session.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, ID, actAs, migratedDb, seed, uuid } from "./helpers";

const STALE = "QW002";
const NOT_ACTIVE = "QW003";
const NOT_FOUND = "QW404";
const INVALID = "QW400";

let db: PGlite;

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

// A: A1 primary (60 routine minutes set aside), A2 secondary (none). B: B1 primary.
beforeEach(async () => {
  await seed(db);
  await db.exec(`
    update public.subquests set status = 'active', active_role = 'primary'
      where id in ('${ID.subquestA1}', '${ID.subquestB1}');
    update public.subquests set status = 'active', active_role = 'secondary'
      where id = '${ID.subquestA2}';
  `);
});

afterAll(() => db.close());

type Result<T> = { rows: T[]; error: { code?: string; message: string } | null };

async function as<T extends object = Record<string, any>>(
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

async function sql<T extends object = Record<string, any>>(text: string, params: unknown[] = []) {
  await db.exec("reset role");
  return (await db.query<T>(text, params)).rows;
}

const FUTURE = "2099-06-10";

const startCycle = (user: string, expected: string | null = null, reason: string | null = null) =>
  as<{ r: any }>(
    user,
    "select public.start_cycle($1, $2, $3, $4, $5::jsonb, $6, $7, $8) as r",
    [
      "two_week",
      FUTURE,
      "America/New_York",
      600,
      JSON.stringify([
        {
          role: "primary",
          subquestId: user === A ? ID.subquestA1 : ID.subquestB1,
          outcomes: ["Ship the pilot"],
          allocationMinutes: 300,
          routineMinutes: 60,
        },
        ...(user === A
          ? [
              {
                role: "secondary",
                subquestId: ID.subquestA2,
                outcomes: ["Draft chapter one"],
                allocationMinutes: 120,
                routineMinutes: 0,
              },
            ]
          : []),
      ]),
      false,
      expected,
      reason,
    ]
  );

type Commitment = { id: string; role: string };
const commitments = async (user: string): Promise<Commitment[]> =>
  (await as(user, "select public.list_routines() as r")).rows[0].r.commitments;

type Fields = Partial<{
  commitment: string;
  name: string;
  cue: string;
  weekdays: number[];
  minutes: number;
  minimum: string;
  start: string | null;
  tz: string | null;
}>;

const create = (user: string, f: Fields = {}) =>
  as<{ r: any }>(
    user,
    "select public.create_routine($1, $2, $3, $4::smallint[], $5, $6, $7::time, $8) as r",
    [
      f.commitment,
      f.name ?? "Morning writing",
      f.cue ?? "After coffee",
      f.weekdays ?? [1, 3, 5],
      f.minutes ?? 20,
      f.minimum ?? "Write one analogy",
      f.start ?? null,
      f.tz ?? null,
    ]
  );

const update = (user: string, id: string, revision: number, f: Fields = {}) =>
  as<{ r: any }>(
    user,
    "select public.update_routine($1, $2, $3, $4, $5::smallint[], $6, $7, $8::time, $9) as r",
    [
      id,
      revision,
      f.name ?? "Morning writing",
      f.cue ?? "After coffee",
      f.weekdays ?? [1, 3, 5],
      f.minutes ?? 20,
      f.minimum ?? "Write one analogy",
      f.start ?? null,
      f.tz ?? null,
    ]
  );

const setStatus = (user: string, id: string, revision: number, status: string) =>
  as<{ r: any }>(user, "select public.set_routine_status($1, $2, $3) as r", [id, revision, status]);

const practice = (
  user: string,
  routine: string,
  o: Partial<{ request: string; kind: string; at: string; minutes: number | null; notes: string | null }> = {}
) =>
  as<{ r: any }>(user, "select public.record_practice($1, $2, $3, $4, $5, $6) as r", [
    o.request ?? uuid(1),
    routine,
    o.kind ?? "full",
    o.at ?? "2026-12-20T10:00:00Z",
    o.minutes === undefined ? null : o.minutes,
    o.notes === undefined ? null : o.notes,
  ]);

/** A starts a cycle and the primary commitment's id comes back. */
async function setup() {
  const started = await startCycle(A);
  expect(started.error).toBeNull();
  const list = await commitments(A);
  return {
    cycleId: started.rows[0].r.cycle.id as string,
    primary: list.find((c) => c.role === "primary")!.id,
    secondary: list.find((c) => c.role === "secondary")!.id,
  };
}

describe("create_routine", () => {
  it("shows three mornings at 20 minutes as 60 planned weekly minutes", async () => {
    const { primary } = await setup();
    const made = await create(A, { commitment: primary });
    expect(made.error).toBeNull();
    expect(made.rows[0].r).toMatchObject({
      name: "Morning writing",
      weekdays: [1, 3, 5],
      sessionMinutes: 20,
      weeklyMinutes: 60,
      status: "active",
      revision: 1,
    });

    const listed = (await as(A, "select public.list_routines() as r")).rows[0].r;
    const item = listed.commitments.find((c: Commitment) => c.id === primary);
    expect(item).toMatchObject({ plannedMinutes: 60, routineMinutes: 60, overBudget: false });
    expect(item.routines).toHaveLength(1);
  });

  it("sorts weekdays, drops repeats, and keeps the optional start time with its zone", async () => {
    const { primary } = await setup();
    const made = await create(A, {
      commitment: primary,
      weekdays: [5, 1, 5, 3],
      start: "07:30",
      tz: "America/New_York",
    });
    expect(made.rows[0].r).toMatchObject({
      weekdays: [1, 3, 5],
      weeklyMinutes: 60,
      startTime: "07:30",
      timezone: "America/New_York",
    });
  });

  it("warns about going over the routine minutes set aside but never refuses", async () => {
    const { primary, secondary } = await setup();
    expect((await create(A, { commitment: primary })).error).toBeNull(); // 60 of 60
    const extra = await create(A, { commitment: primary, name: "Evening", weekdays: [2, 4], minutes: 15 });
    expect(extra.error).toBeNull(); // 90 of 60
    // The secondary set aside nothing, and still takes a routine.
    expect((await create(A, { commitment: secondary, name: "Reading" })).error).toBeNull();

    const listed = (await as(A, "select public.list_routines() as r")).rows[0].r;
    const byId = Object.fromEntries(listed.commitments.map((c: any) => [c.id, c]));
    expect(byId[primary]).toMatchObject({ plannedMinutes: 90, routineMinutes: 60, overBudget: true });
    expect(byId[secondary]).toMatchObject({ plannedMinutes: 60, routineMinutes: 0, overBudget: true });
    // The cycle's own numbers are untouched.
    const [row] = await sql("select routine_minutes, allocation_minutes from public.cycle_commitments where id = $1", [
      primary,
    ]);
    expect(row).toMatchObject({ routine_minutes: 60, allocation_minutes: 300 });
  });

  it("does not count paused routines as planned time", async () => {
    const { primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    expect((await setStatus(A, made.id, 1, "paused")).error).toBeNull();
    const item = (await commitments(A)).find((c: any) => c.id === primary) as any;
    expect(item.plannedMinutes).toBe(0);
    expect(item.routines).toHaveLength(1); // still listed, as paused
    expect(item.routines[0].status).toBe("paused");
  });

  describe("invalid input", () => {
    it.each([
      ["zero session minutes", { minutes: 0 }, "23514"],
      ["negative session minutes", { minutes: -5 }, "23514"],
      ["more than a day", { minutes: 1441 }, "23514"],
      ["a blank name", { name: "   " }, "23514"],
      ["a blank cue", { cue: "" }, "23514"],
      ["a blank minimum version", { minimum: " " }, "23514"],
      ["a name over 120 characters", { name: "x".repeat(121) }, "23514"],
      ["no weekdays", { weekdays: [] }, INVALID],
      ["a weekday of 0", { weekdays: [0, 1] }, INVALID],
      ["a weekday of 8", { weekdays: [1, 8] }, INVALID],
      ["a start time without a zone", { start: "07:30" }, INVALID],
      ["a zone without a start time", { tz: "UTC" }, INVALID],
      ["an unknown zone", { start: "07:30", tz: "Mars/Olympus" }, INVALID],
    ] as [string, Fields, string][])("refuses %s and writes nothing", async (_label, fields, code) => {
      const { primary } = await setup();
      const result = await create(A, { commitment: primary, ...fields });
      expect(result.error?.code).toBe(code);
      expect(await sql("select id from public.routines")).toEqual([]);
    });
  });

  it("answers 404 for a missing commitment and for another user's", async () => {
    const { primary } = await setup();
    expect((await create(A, { commitment: uuid(999) })).error?.code).toBe(NOT_FOUND);
    expect((await create(B, { commitment: primary })).error?.code).toBe(NOT_FOUND);
    expect(await sql("select id from public.routines")).toEqual([]);
  });

  it("refuses a signed-out caller", async () => {
    const { primary } = await setup();
    expect((await create(null as unknown as string, { commitment: primary })).error?.message).toMatch(
      /permission denied/
    );
  });
});

describe("update_routine and set_routine_status", () => {
  it("changes a routine, goes up one revision, and keeps the earlier plan", async () => {
    const { primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    const changed = await update(A, made.id, 1, { name: "Dawn writing", weekdays: [1, 2], minutes: 30 });
    expect(changed.error).toBeNull();
    expect(changed.rows[0].r).toMatchObject({ name: "Dawn writing", weeklyMinutes: 60, revision: 2 });

    const revisions = await sql("select revision_no, kind, plan from public.routine_revisions order by revision_no");
    expect(revisions.map((r: any) => [r.revision_no, r.kind])).toEqual([
      [1, "created"],
      [2, "changed"],
    ]);
    expect(revisions[0].plan).toMatchObject({ name: "Morning writing", sessionMinutes: 20, weekdays: [1, 3, 5] });
    expect(revisions[1].plan).toMatchObject({ name: "Dawn writing", sessionMinutes: 30 });
  });

  it("refuses a stale revision and changes nothing", async () => {
    const { primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    await update(A, made.id, 1, { name: "First change" });

    const stale = await update(A, made.id, 1, { name: "Second change" });
    expect(stale.error?.code).toBe(STALE);
    expect((await setStatus(A, made.id, 1, "paused")).error?.code).toBe(STALE);
    const [row] = await sql("select name, status, revision from public.routines");
    expect(row).toMatchObject({ name: "First change", status: "active", revision: 2 });
    expect(await sql("select id from public.routine_revisions")).toHaveLength(2);
  });

  it("pauses and resumes with a revision each, and refuses repeating a state", async () => {
    const { primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    expect((await setStatus(A, made.id, 1, "paused")).rows[0].r).toMatchObject({ status: "paused", revision: 2 });
    expect((await setStatus(A, made.id, 2, "paused")).error?.code).toBe(NOT_ACTIVE);
    expect((await setStatus(A, made.id, 2, "active")).rows[0].r).toMatchObject({ status: "active", revision: 3 });
    expect((await setStatus(A, made.id, 3, "done")).error?.code).toBe(INVALID);

    const kinds = await sql("select kind from public.routine_revisions order by revision_no");
    expect(kinds.map((r: any) => r.kind)).toEqual(["created", "paused", "resumed"]);
  });

  it("answers 404 for another user's routine, and changes nothing", async () => {
    const { primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    await startCycle(B);
    expect((await update(B, made.id, 1, { name: "Mine now" })).error?.code).toBe(NOT_FOUND);
    expect((await setStatus(B, made.id, 1, "paused")).error?.code).toBe(NOT_FOUND);
    expect((await update(A, uuid(998), 1)).error?.code).toBe(NOT_FOUND);
    const [row] = await sql("select name, status, revision from public.routines");
    expect(row).toMatchObject({ name: "Morning writing", status: "active", revision: 1 });
  });

  it("refuses bad input without changing anything", async () => {
    const { primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    expect((await update(A, made.id, 1, { minutes: 0 })).error?.code).toBe("23514");
    expect((await update(A, made.id, 1, { weekdays: [] })).error?.code).toBe(INVALID);
    expect((await update(A, made.id, 0)).error?.code).toBe(INVALID);
    const [row] = await sql("select revision, session_minutes from public.routines");
    expect(row).toMatchObject({ revision: 1, session_minutes: 20 });
  });
});

describe("routines and a replaced cycle", () => {
  it("stay with the old cycle, readable and unchanged, and the new cycle starts empty", async () => {
    const { cycleId, primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    await practice(A, made.id, { kind: "minimum", notes: "One analogy" });

    const replaced = await startCycle(A, cycleId, "Replan");
    expect(replaced.error).toBeNull();

    // The new cycle has no routines.
    const now = (await as(A, "select public.list_routines() as r")).rows[0].r;
    expect(now.cycle.id).toBe(replaced.rows[0].r.cycle.id);
    expect(now.commitments.flatMap((c: any) => c.routines)).toEqual([]);

    // The old one still has them, with the plan they had.
    const old = (await as(A, "select public.list_routines($1) as r", [cycleId])).rows[0].r;
    expect(old.cycle.status).toBe("replaced");
    const oldRoutines = old.commitments.flatMap((c: any) => c.routines);
    expect(oldRoutines).toHaveLength(1);
    expect(oldRoutines[0]).toMatchObject({ id: made.id, name: "Morning writing", weeklyMinutes: 60 });
    expect(await sql("select id from public.journal_entries where routine_id = $1", [made.id])).toHaveLength(1);
  });

  it("cannot be created, changed, paused or practised once the cycle is replaced", async () => {
    const { cycleId, primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    await startCycle(A, cycleId, "Replan");

    expect((await create(A, { commitment: primary })).error?.code).toBe(NOT_ACTIVE);
    expect((await update(A, made.id, 1, { name: "Late edit" })).error?.code).toBe(NOT_ACTIVE);
    expect((await setStatus(A, made.id, 1, "paused")).error?.code).toBe(NOT_ACTIVE);
    expect((await practice(A, made.id)).error?.code).toBe(NOT_ACTIVE);
    const [row] = await sql("select name, status, revision from public.routines");
    expect(row).toMatchObject({ name: "Morning writing", status: "active", revision: 1 });
  });

  it("answers 404 when asking for a cycle that is not yours", async () => {
    const { cycleId } = await setup();
    expect((await as(B, "select public.list_routines($1) as r", [cycleId])).error?.code).toBe(NOT_FOUND);
    expect((await as(A, "select public.list_routines($1) as r", [uuid(997)])).error?.code).toBe(NOT_FOUND);
  });

  it("lists nothing, not an error, for a user with no cycle", async () => {
    const listed = (await as(A, "select public.list_routines() as r")).rows[0].r;
    expect(listed).toEqual({ cycle: null, commitments: [] });
  });
});

describe("record_practice", () => {
  async function routine() {
    const { primary } = await setup();
    return (await create(A, { commitment: primary })).rows[0].r as { id: string; cycleId: string };
  }

  it("records a minimum version as a minimum, with no actual time it did not have", async () => {
    const made = await routine();
    const result = await practice(A, made.id, { kind: "minimum", notes: "One analogy about caches" });
    expect(result.error).toBeNull();
    const { entry, created } = result.rows[0].r;
    expect(created).toBe(true);
    expect(entry).toMatchObject({
      entry_type: "practice",
      practice_kind: "minimum",
      actual_minutes: null,
      body: "One analogy about caches",
      routine_id: made.id,
      cycle_id: made.cycleId,
      subquest_id: ID.subquestA1,
      quest_id: ID.questA1,
      stage_id: ID.stageA1,
      owner_id: A,
    });
  });

  it("records a full session with the actual minutes, kept apart from the planned ones", async () => {
    const made = await routine();
    const { entry } = (await practice(A, made.id, { kind: "full", minutes: 17 })).rows[0].r;
    expect(entry).toMatchObject({ practice_kind: "full", actual_minutes: 17, body: "Full practice" });
    const [row] = await sql("select session_minutes, weekly_minutes from public.routines");
    expect(row).toMatchObject({ session_minutes: 20, weekly_minutes: 60 });
  });

  it("says only the kind of practice when there are no notes", async () => {
    const made = await routine();
    expect((await practice(A, made.id, { kind: "minimum" })).rows[0].r.entry.body).toBe("Minimum version");
  });

  it("saves once per request id: a repeat returns the first entry", async () => {
    const made = await routine();
    const first = await practice(A, made.id, { kind: "minimum", notes: "First" });
    const again = await practice(A, made.id, { kind: "full", minutes: 40, notes: "Second" });
    expect(again.rows[0].r.created).toBe(false);
    expect(again.rows[0].r.entry).toMatchObject({ id: first.rows[0].r.entry.id, body: "First", practice_kind: "minimum" });
    expect(await sql("select id from public.journal_entries")).toHaveLength(1);
  });

  it("refuses a request id that already saved something else", async () => {
    const made = await routine();
    const other = (await create(A, { commitment: (await commitments(A))[1].id })).rows[0].r;
    await practice(A, made.id);
    expect((await practice(A, other.id)).error?.code).toBe(INVALID);
  });

  it("keeps earlier practice when the routine is paused, and offers no new practice", async () => {
    const made = await routine();
    await practice(A, made.id, { request: uuid(1) });
    await setStatus(A, made.id, 1, "paused");

    expect((await practice(A, made.id, { request: uuid(2) })).error?.code).toBe(NOT_ACTIVE);
    expect(await sql("select id from public.journal_entries where routine_id = $1", [made.id])).toHaveLength(1);
    // A repeat of the saved request still answers with it.
    expect((await practice(A, made.id, { request: uuid(1) })).rows[0].r.created).toBe(false);

    // Resuming brings it back.
    await setStatus(A, made.id, 2, "active");
    expect((await practice(A, made.id, { request: uuid(3) })).error).toBeNull();
  });

  it.each([
    ["an unknown kind", { kind: "half" }],
    ["zero actual minutes", { minutes: 0 }],
    ["negative actual minutes", { minutes: -3 }],
    ["more than a day", { minutes: 1441 }],
    ["notes over 2000 characters", { notes: "x".repeat(2001) }],
    ["a time well in the future", { at: "2099-01-01T00:00:00Z" }],
  ])("refuses %s and writes nothing", async (_label, over) => {
    const made = await routine();
    expect((await practice(A, made.id, over)).error?.code).toBe(INVALID);
    expect(await sql("select id from public.journal_entries")).toEqual([]);
  });

  it("answers 404 for another user's routine and a missing one", async () => {
    const made = await routine();
    await startCycle(B);
    expect((await practice(B, made.id)).error?.code).toBe(NOT_FOUND);
    expect((await practice(A, uuid(996))).error?.code).toBe(NOT_FOUND);
    expect(await sql("select id from public.journal_entries")).toEqual([]);
  });

  it("creates nothing overdue: a week with no practice leaves no records at all", async () => {
    await routine();
    expect(await sql("select id from public.journal_entries")).toEqual([]);
  });
});

describe("tables", () => {
  async function seeded() {
    const { primary } = await setup();
    const made = (await create(A, { commitment: primary })).rows[0].r;
    await practice(A, made.id, { kind: "minimum" });
    return made as { id: string; cycleId: string };
  }

  it.each(["routines", "routine_revisions"])("%s: another user reads nothing", async (table) => {
    await seeded();
    expect((await sql(`select id from public.${table}`)).length).toBeGreaterThan(0);
    expect((await as(B, `select id from public.${table}`)).rows).toEqual([]);
    expect((await as(A, `select id from public.${table}`)).rows.length).toBeGreaterThan(0);
  });

  it.each(["routines", "routine_revisions"])("%s: nobody writes directly", async (table) => {
    await seeded();
    for (const user of [A, B, null]) {
      for (const text of [
        `update public.${table} set owner_id = owner_id`,
        `delete from public.${table}`,
        `truncate public.${table}`,
      ]) {
        expect((await as(user, text)).error?.message, `${user} ${text}`).toMatch(/permission denied/);
      }
    }
    expect((await as(A, `insert into public.${table} (owner_id) values ('${A}')`)).error?.message).toMatch(
      /permission denied/
    );
  });

  it("keeps clients from putting a routine on a journal entry by hand", async () => {
    const made = await seeded();
    const insert = (extra: string, values: string) =>
      as(
        A,
        `insert into public.journal_entries
           (quest_id, entry_type, occurred_at, body, client_request_id${extra})
         values ($1, 'practice', now(), 'By hand', $2${values})`,
        [ID.questA1, uuid(50)]
      );
    // Plain practice entries still work.
    expect((await insert("", "")).error).toBeNull();
    for (const [extra, values] of [
      [", routine_id, cycle_id, practice_kind", `, '${made.id}', '${made.cycleId}', 'full'`],
      [", practice_kind", ", 'minimum'"],
      [", actual_minutes", ", 30"],
    ]) {
      const result = await as(
        A,
        `insert into public.journal_entries
           (quest_id, entry_type, occurred_at, body, client_request_id${extra})
         values ($1, 'practice', now(), 'By hand', $2${values})`,
        [ID.questA1, uuid(51)]
      );
      expect(result.error?.message, extra).toMatch(/row-level security|violates/);
    }
  });

  it("refuses practice columns that do not fit together, even for a superuser", async () => {
    const made = await seeded();
    const base = (cols: string, vals: string) =>
      sql(
        `insert into public.journal_entries
           (owner_id, quest_id, entry_type, occurred_at, body, client_request_id${cols})
         values ('${A}', '${ID.questA1}', $1, now(), 'x', gen_random_uuid()${vals})`,
        [cols.includes("routine_id") ? "reflection" : "practice"]
      );
    // A routine on something that is not practice.
    await expect(
      base(", routine_id, cycle_id, practice_kind", `, '${made.id}', '${made.cycleId}', 'full'`)
    ).rejects.toMatchObject({ code: "23514" });
    // A kind without a routine.
    await expect(base(", practice_kind", ", 'full'")).rejects.toMatchObject({ code: "23514" });
  });

  it("refuses a routine pointing at another user's or another cycle's commitment", async () => {
    const { cycleId, primary } = await setup();
    await startCycle(B);
    const [other] = await sql<{ id: string }>(
      "select id from public.cycle_commitments where owner_id = $1 limit 1",
      [B]
    );
    const insert = (owner: string, commitment: string, cycle: string) =>
      sql(
        `insert into public.routines (owner_id, cycle_id, commitment_id, name, cue, weekdays, session_minutes, minimum_version)
         values ($1, $2, $3, 'x', 'y', '{1}', 5, 'z')`,
        [owner, cycle, commitment]
      );
    await expect(insert(A, other.id, cycleId)).rejects.toMatchObject({ code: "23503" });
    await expect(insert(B, primary, cycleId)).rejects.toMatchObject({ code: "23503" });
    await expect(insert(A, primary, cycleId)).resolves.toBeDefined();
  });

  it("goes away with the user", async () => {
    await seeded();
    await sql("delete from auth.users where id = $1", [A]);
    expect(await sql("select id from public.routines")).toEqual([]);
    expect(await sql("select id from public.journal_entries where owner_id = $1", [A])).toEqual([]);
  });
});
