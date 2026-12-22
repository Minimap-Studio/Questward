// Cycles (B006 part A), run for real in PGlite as signed-in users. PGlite has one
// connection, so two truly simultaneous starts cannot run here; what makes them
// safe is tested instead: the per-user lock's stale-ID check (the second start sees
// the first one's cycle) and the partial unique index that backs it up (AC4).
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { REVIEW_DATE_CASES } from "../support/cycle-date-cases";
import { A, B, ID, actAs, migratedDb, seed } from "./helpers";

const STALE = "QW002";
const NOT_ACTIVE = "QW003";
const OVER_CAPACITY = "QW004";
const NOT_FOUND = "QW404";
const INVALID_INPUT = "QW400";

let db: PGlite;

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

// A has A1 primary and A2 secondary, A3 in the backlog. B has B1 primary.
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

// Far in the future, so the "today or later" rule holds whenever the suite runs.
const FUTURE = "2099-06-10";

type Commitment = {
  role: string;
  subquestId: string;
  outcomes: unknown[];
  allocationMinutes: unknown;
  routineMinutes?: unknown;
  title?: string;
};

const primary = (over: Partial<Commitment> = {}): Commitment => ({
  role: "primary",
  subquestId: ID.subquestA1,
  outcomes: ["Ship the pilot"],
  allocationMinutes: 300,
  routineMinutes: 0,
  ...over,
});
const secondary = (over: Partial<Commitment> = {}): Commitment => ({
  role: "secondary",
  subquestId: ID.subquestA2,
  outcomes: ["Draft chapter one"],
  allocationMinutes: 120,
  routineMinutes: 0,
  ...over,
});

type Args = {
  cadence: string | null;
  start: string | null;
  timezone: string | null;
  available: number | null;
  commitments: unknown;
  acknowledge: boolean | null;
  expected: string | null;
  reason: string | null;
};

const defaults = (): Args => ({
  cadence: "two_week",
  start: FUTURE,
  timezone: "America/New_York",
  available: 600,
  commitments: [primary(), secondary()],
  acknowledge: false,
  expected: null,
  reason: null,
});

type Current = {
  cycle: null | {
    id: string;
    cadence: string;
    startDate: string;
    reviewDate: string;
    availableMinutes: number;
    status: string;
    overCapacityAcknowledged: boolean;
  };
  original: null | { commitments: Record<string, unknown>[]; availableMinutes: number };
  current: unknown;
  revisionNo: number;
  reviewReady: boolean;
};

function start(user: string | null, over: Partial<Args> = {}) {
  const a = { ...defaults(), ...over };
  return as<{ r: Current }>(
    user,
    "select public.start_cycle($1, $2, $3, $4, $5::jsonb, $6, $7, $8) as r",
    [a.cadence, a.start, a.timezone, a.available, JSON.stringify(a.commitments), a.acknowledge, a.expected, a.reason]
  );
}

const current = async (user: string) =>
  (await as<{ r: Current }>(user, "select public.get_current_cycle() as r")).rows[0].r;

/** Everything a failed call must leave alone. */
async function snapshot() {
  return {
    cycles: await sql("select id, status from public.cycles order by id"),
    commitments: await sql("select id, cycle_id from public.cycle_commitments order by id"),
    revisions: await sql("select id, cycle_id from public.cycle_revisions order by id"),
  };
}

describe("review dates in SQL", () => {
  it.each(REVIEW_DATE_CASES)("$name", async ({ cadence, start: from, review }) => {
    const { rows } = await as<{ d: string }>(
      A,
      "select public.compute_review_date($1, $2::date)::text as d",
      [cadence, from]
    );
    expect(rows[0].d).toBe(review);
  });

  it("saves the computed review date with a monthly cycle starting Jan 31", async () => {
    const res = await start(A, { cadence: "month", start: "2099-01-31", timezone: "UTC" });
    expect(res.error).toBeNull();
    expect(res.rows[0].r.cycle?.reviewDate).toBe("2099-02-28");
  });

  it("saves Feb 29 for a leap-year Jan 31", async () => {
    const res = await start(A, { cadence: "month", start: "2096-01-31", timezone: "UTC" });
    expect(res.rows[0].r.cycle?.reviewDate).toBe("2096-02-29");
  });

  it("saves 14 local dates across the spring DST change in America/New_York", async () => {
    // US clocks change on the second Sunday of March: 2099-03-08.
    const res = await start(A, { start: "2099-03-01", timezone: "America/New_York" });
    expect(res.rows[0].r.cycle?.reviewDate).toBe("2099-03-15");
  });

  it("saves 14 local dates across the autumn DST change in America/New_York", async () => {
    // And on the first Sunday of November: 2099-11-01.
    const res = await start(A, { start: "2099-10-25", timezone: "America/New_York" });
    expect(res.rows[0].r.cycle?.reviewDate).toBe("2099-11-08");
  });
});

describe("start_cycle", () => {
  it("starts a cycle with a primary and a secondary and returns it", async () => {
    const res = await start(A, { cadence: "month", start: "2099-01-31" });
    expect(res.error).toBeNull();
    const r = res.rows[0].r;
    expect(r.cycle).toMatchObject({
      cadence: "month",
      startDate: "2099-01-31",
      reviewDate: "2099-02-28",
      availableMinutes: 600,
      status: "current",
      overCapacityAcknowledged: false,
    });
    expect(r.revisionNo).toBe(0);
    expect(r.reviewReady).toBe(false);
    expect(r.original?.commitments).toEqual([
      {
        role: "primary",
        subquestId: ID.subquestA1,
        title: "A sub 1",
        outcomes: ["Ship the pilot"],
        allocationMinutes: 300,
        routineMinutes: 0,
      },
      {
        role: "secondary",
        subquestId: ID.subquestA2,
        title: "A sub 2",
        outcomes: ["Draft chapter one"],
        allocationMinutes: 120,
        routineMinutes: 0,
      },
    ]);
    expect(r.current).toEqual(r.original);
    expect(await current(A)).toEqual(r);
  });

  it("saves a cycle with no secondary", async () => {
    const res = await start(A, { commitments: [primary()] });
    expect(res.error).toBeNull();
    expect(res.rows[0].r.original?.commitments).toHaveLength(1);
  });

  it("counts each allocation once: routine minutes are inside it, not added", async () => {
    // 300 + 120 = 420 needs 420 minutes. Adding routine minutes (200 + 100) would make 720.
    const commitments = [
      primary({ allocationMinutes: 300, routineMinutes: 200 }),
      secondary({ allocationMinutes: 120, routineMinutes: 100 }),
    ];
    const ok = await start(A, { available: 420, commitments });
    expect(ok.error).toBeNull();
    expect(ok.rows[0].r.cycle?.overCapacityAcknowledged).toBe(false);

    await sql("delete from public.cycles");
    const over = await start(A, { available: 419, commitments });
    expect(over.error?.code).toBe(OVER_CAPACITY);
  });

  it("refuses an over-capacity plan until it is acknowledged, and never changes available minutes", async () => {
    const before = await snapshot();
    const refused = await start(A, { available: 100 });
    expect(refused.error?.code).toBe(OVER_CAPACITY);
    expect(await snapshot()).toEqual(before);

    const accepted = await start(A, { available: 100, acknowledge: true });
    expect(accepted.error).toBeNull();
    expect(accepted.rows[0].r.cycle).toMatchObject({
      availableMinutes: 100,
      overCapacityAcknowledged: true,
    });
  });

  it("does not record an acknowledgement for a plan that fits", async () => {
    const res = await start(A, { acknowledge: true });
    expect(res.rows[0].r.cycle?.overCapacityAcknowledged).toBe(false);
  });

  it("reads the title from the subquest and ignores one sent by the caller", async () => {
    const res = await start(A, { commitments: [primary({ title: "Injected title" })] });
    expect(res.rows[0].r.original?.commitments[0]).toMatchObject({ title: "A sub 1" });
  });

  it("trims outcomes", async () => {
    const res = await start(A, { commitments: [primary({ outcomes: ["  Ship it \n", "Second"] })] });
    expect(res.rows[0].r.original?.commitments[0]).toMatchObject({ outcomes: ["Ship it", "Second"] });
  });

  it("allows today in the chosen time zone and refuses yesterday", async () => {
    const [{ today }] = await sql<{ today: string }>(
      "select public.today_in('Pacific/Kiritimati')::text as today"
    );
    const [{ yesterday }] = await sql<{ yesterday: string }>(
      "select (public.today_in('Pacific/Kiritimati') - 1)::text as yesterday"
    );
    const ok = await start(A, { start: today, timezone: "Pacific/Kiritimati" });
    expect(ok.error).toBeNull();
    await sql("delete from public.cycles");
    const past = await start(A, { start: yesterday, timezone: "Pacific/Kiritimati" });
    expect(past.error?.code).toBe(INVALID_INPUT);
  });

  it("says a cycle is ready for review once its review date has come, and does nothing else", async () => {
    await start(A);
    expect((await current(A)).reviewReady).toBe(false);

    // Move the dates into the past, as a superuser, to stand in for time passing.
    await sql(
      "update public.cycles set start_date = current_date - 20, review_date = current_date - 6"
    );
    const after = await current(A);
    expect(after.reviewReady).toBe(true);
    expect(after.cycle?.status).toBe("current");
    expect(await sql("select id from public.cycles")).toHaveLength(1);
    expect(await sql("select id from public.cycle_revisions")).toHaveLength(0);
  });

  it("returns an empty answer with no cycle", async () => {
    expect(await current(A)).toEqual({
      cycle: null,
      original: null,
      current: null,
      revisionNo: 0,
      reviewReady: false,
    });
  });

  describe("input", () => {
    const bad: [string, Partial<Args>][] = [
      ["an unknown cadence", { cadence: "week" }],
      ["no cadence", { cadence: null }],
      ["no start date", { start: null }],
      ["an unknown time zone", { timezone: "Mars/Olympus" }],
      ["no time zone", { timezone: null }],
      ["zero available minutes", { available: 0 }],
      ["more than a week of available minutes", { available: 10081 }],
      ["no commitments", { commitments: [] }],
      ["commitments that are not a list", { commitments: { role: "primary" } }],
      ["three commitments", { commitments: [primary(), secondary(), secondary()] }],
      ["no primary", { commitments: [secondary()] }],
      ["two primaries", { commitments: [primary(), primary({ subquestId: ID.subquestA2 })] }],
      ["the same subquest twice", { commitments: [primary(), secondary({ subquestId: ID.subquestA1 })] }],
      ["an unknown role", { commitments: [primary({ role: "tertiary" })] }],
      ["a subquest id that is not a uuid", { commitments: [primary({ subquestId: "nope" })] }],
      ["no outcomes", { commitments: [primary({ outcomes: [] })] }],
      ["four outcomes", { commitments: [primary({ outcomes: ["a", "b", "c", "d"] })] }],
      ["a blank outcome", { commitments: [primary({ outcomes: ["   "] })] }],
      ["an outcome over 500 characters", { commitments: [primary({ outcomes: ["x".repeat(501)] })] }],
      ["an outcome that is not text", { commitments: [primary({ outcomes: [5] })] }],
      ["zero allocation", { commitments: [primary({ allocationMinutes: 0 })] }],
      ["a fractional allocation", { commitments: [primary({ allocationMinutes: 30.5 })] }],
      ["an allocation that is not a number", { commitments: [primary({ allocationMinutes: "30" })] }],
      ["negative routine minutes", { commitments: [primary({ routineMinutes: -1 })] }],
      ["routine minutes above the allocation", { commitments: [primary({ allocationMinutes: 60, routineMinutes: 61 })] }],
    ];

    it.each(bad)("refuses %s, changing nothing", async (_name, over) => {
      const before = await snapshot();
      const res = await start(A, over);
      expect(res.error?.code).toBe(INVALID_INPUT);
      expect(await snapshot()).toEqual(before);
    });

    it("accepts 500-character outcomes and routine minutes equal to the allocation", async () => {
      const res = await start(A, {
        commitments: [primary({ outcomes: ["x".repeat(500)], allocationMinutes: 60, routineMinutes: 60 })],
      });
      expect(res.error).toBeNull();
    });

    it("treats missing routine minutes as zero", async () => {
      const item = primary();
      delete item.routineMinutes;
      const res = await start(A, { commitments: [item] });
      expect(res.rows[0].r.original?.commitments[0]).toMatchObject({ routineMinutes: 0 });
    });
  });

  describe("ownership and roles", () => {
    it("is refused for anon, and for a session with no user", async () => {
      const anon = await as(
        null,
        "select public.start_cycle('month', $1, 'UTC', 600, $2::jsonb, false, null, null)",
        [FUTURE, JSON.stringify([primary()])]
      );
      expect(anon.error?.message).toMatch(/permission denied/);

      await actAs(db, "authenticated");
      await expect(
        db.query("select public.start_cycle('month', $1, 'UTC', 600, $2::jsonb, false, null, null)", [
          FUTURE,
          JSON.stringify([primary()]),
        ])
      ).rejects.toMatchObject({ code: "28000" });
    });

    it("treats another user's subquest as not found", async () => {
      const before = await snapshot();
      const res = await start(A, { commitments: [primary({ subquestId: ID.subquestB1 })] });
      expect(res.error?.code).toBe(NOT_FOUND);
      expect(await snapshot()).toEqual(before);
    });

    it("treats a missing subquest the same way", async () => {
      const res = await start(A, {
        commitments: [primary({ subquestId: "00000000-0000-4000-8000-00000000ffff" })],
      });
      expect(res.error?.code).toBe(NOT_FOUND);
    });

    it("refuses a subquest that is not active", async () => {
      const res = await start(A, { commitments: [primary({ subquestId: ID.subquestA3 })] });
      expect(res.error?.code).toBe(NOT_ACTIVE);
    });

    it("refuses a subquest in the other role than the one it holds", async () => {
      const res = await start(A, {
        commitments: [primary({ subquestId: ID.subquestA2 }), secondary({ subquestId: ID.subquestA1 })],
      });
      expect(res.error?.code).toBe(NOT_ACTIVE);
    });

    it("refuses a paused subquest", async () => {
      await sql(
        `update public.subquests set status = 'paused', active_role = null where id = '${ID.subquestA2}'`
      );
      const res = await start(A, {});
      expect(res.error?.code).toBe(NOT_ACTIVE);
    });

    it("lets each user have their own current cycle", async () => {
      expect((await start(A)).error).toBeNull();
      const b = await start(B, { commitments: [primary({ subquestId: ID.subquestB1 })] });
      expect(b.error).toBeNull();
      expect(await sql("select id from public.cycles where status = 'current'")).toHaveLength(2);
      expect((await current(B)).original?.commitments).toHaveLength(1);
    });
  });

  describe("one current cycle (AC4)", () => {
    it("refuses a second start that did not see the first: the loser gets a stale error", async () => {
      expect((await start(A)).error).toBeNull();
      const before = await snapshot();

      // A concurrent request waits for the per-user lock, then sees the first
      // cycle but still carries "no current cycle".
      const loser = await start(A, { expected: null });
      expect(loser.error?.code).toBe(STALE);
      expect(await snapshot()).toEqual(before);
      expect(await sql("select id from public.cycles where status = 'current'")).toHaveLength(1);
    });

    it("also backs the rule with a unique index, whatever writes the rows", async () => {
      await start(A);
      await db.exec("reset role");
      await expect(
        db.query(
          `insert into public.cycles (owner_id, cadence, start_date, review_date, timezone, available_minutes)
           values ('${A}', 'month', '2099-01-01', '2099-02-01', 'UTC', 100)`
        )
      ).rejects.toMatchObject({ code: "23505" });
      // A replaced cycle does not count.
      await db.exec(
        `insert into public.cycles (owner_id, cadence, start_date, review_date, timezone, available_minutes, status)
         values ('${A}', 'month', '2099-01-01', '2099-02-01', 'UTC', 100, 'replaced')`
      );
    });
  });

  describe("replacing", () => {
    it("replaces atomically with a reason, keeping the old cycle's records", async () => {
      const first = (await start(A, { cadence: "month", start: "2099-01-31" })).rows[0].r;
      const oldId = first.cycle!.id;

      const res = await start(A, {
        cadence: "two_week",
        start: "2099-02-01",
        expected: oldId,
        reason: "  Changed jobs  ",
        commitments: [primary({ outcomes: ["A new outcome"], allocationMinutes: 200 })],
      });
      expect(res.error).toBeNull();
      const next = res.rows[0].r;
      expect(next.cycle!.id).not.toBe(oldId);
      expect(next.cycle).toMatchObject({ status: "current", reviewDate: "2099-02-15" });

      const cycles = await sql<{ id: string; status: string }>(
        "select id, status from public.cycles order by created_at, id"
      );
      expect(cycles.filter((c) => c.status === "current").map((c) => c.id)).toEqual([next.cycle!.id]);
      expect(cycles.find((c) => c.id === oldId)?.status).toBe("replaced");

      // The old cycle's commitments are still there, unchanged.
      const old = await sql<{ original_outcomes: string[]; allocation_minutes: number }>(
        `select original_outcomes, allocation_minutes from public.cycle_commitments
         where cycle_id = '${oldId}' order by role`
      );
      expect(old).toEqual([
        { original_outcomes: ["Ship the pilot"], allocation_minutes: 300 },
        { original_outcomes: ["Draft chapter one"], allocation_minutes: 120 },
      ]);

      const revisions = await sql<{
        kind: string;
        reason: string;
        revision_no: number;
        plan: { cadence: string; startDate: string; reviewDate: string; commitments: unknown[] };
      }>(
        `select kind, reason, revision_no, plan from public.cycle_revisions where cycle_id = '${oldId}'`
      );
      expect(revisions).toHaveLength(1);
      expect(revisions[0]).toMatchObject({ kind: "replaced", reason: "Changed jobs", revision_no: 1 });
      expect(revisions[0].plan).toMatchObject({
        cadence: "month",
        startDate: "2099-01-31",
        reviewDate: "2099-02-28",
      });
      expect(revisions[0].plan.commitments).toHaveLength(2);
    });

    it("numbers each replaced cycle's revision from 1", async () => {
      const a = (await start(A)).rows[0].r.cycle!.id;
      const b = (await start(A, { expected: a, reason: "one" })).rows[0].r.cycle!.id;
      await start(A, { expected: b, reason: "two" });
      const rows = await sql<{ cycle_id: string; revision_no: number }>(
        "select cycle_id, revision_no from public.cycle_revisions order by created_at, id"
      );
      expect(rows).toEqual([
        { cycle_id: a, revision_no: 1 },
        { cycle_id: b, revision_no: 1 },
      ]);
    });

    it("needs a reason, and a blank or over-long one is refused", async () => {
      const id = (await start(A)).rows[0].r.cycle!.id;
      const before = await snapshot();
      for (const reason of [null, "", "   ", "x".repeat(501)]) {
        const res = await start(A, { expected: id, reason });
        expect(res.error?.code, String(reason).slice(0, 5)).toBe(INVALID_INPUT);
      }
      expect(await snapshot()).toEqual(before);
    });

    it("refuses a stale expected cycle", async () => {
      const first = (await start(A)).rows[0].r.cycle!.id;
      const second = (await start(A, { expected: first, reason: "Replan" })).rows[0].r.cycle!.id;
      const before = await snapshot();

      // A second tab still holds the first cycle's id.
      const stale = await start(A, { expected: first, reason: "Again" });
      expect(stale.error?.code).toBe(STALE);
      expect(await snapshot()).toEqual(before);
      expect((await current(A)).cycle?.id).toBe(second);
    });

    it("treats another user's cycle id, and a missing one, as not found", async () => {
      const bCycle = (await start(B, { commitments: [primary({ subquestId: ID.subquestB1 })] })).rows[0].r
        .cycle!.id;
      await start(A);
      const before = await snapshot();

      for (const id of [bCycle, "00000000-0000-4000-8000-00000000ffff"]) {
        const res = await start(A, { expected: id, reason: "Replan" });
        expect(res.error?.code).toBe(NOT_FOUND);
      }
      expect(await snapshot()).toEqual(before);
    });

    it("refuses an expected id when there is no current cycle", async () => {
      const a = (await start(A)).rows[0].r.cycle!.id;
      await sql("update public.cycles set status = 'replaced'");
      const res = await start(A, { expected: a, reason: "Replan" });
      expect(res.error?.code).toBe(STALE);
    });

    it("leaves the old cycle current when the new one fails part-way", async () => {
      const id = (await start(A)).rows[0].r.cycle!.id;
      const before = await snapshot();

      // The reason is fine and the cycle matches; the second subquest is not active.
      const res = await start(A, {
        expected: id,
        reason: "Replan",
        commitments: [primary(), secondary({ subquestId: ID.subquestA3 })],
      });
      expect(res.error?.code).toBe(NOT_ACTIVE);
      expect(await snapshot()).toEqual(before);
      expect((await current(A)).cycle).toMatchObject({ id, status: "current" });
      expect(await sql("select id from public.cycle_revisions")).toHaveLength(0);
    });

    it("leaves the old cycle current when the new plan is over capacity and not acknowledged", async () => {
      const id = (await start(A)).rows[0].r.cycle!.id;
      const before = await snapshot();
      const res = await start(A, { expected: id, reason: "Replan", available: 10 });
      expect(res.error?.code).toBe(OVER_CAPACITY);
      expect(await snapshot()).toEqual(before);
    });

    it("rolls everything back if a write fails after the old cycle was changed", async () => {
      const id = (await start(A)).rows[0].r.cycle!.id;
      // A late failure: inserting the new commitments raises.
      await db.exec("reset role");
      await db.exec(
        `create function public.test_fail_commitments() returns trigger language plpgsql as
           $$ begin raise exception 'boom' using errcode = 'XX001'; end $$;
         create trigger test_fail before insert on public.cycle_commitments
           for each row execute function public.test_fail_commitments();`
      );
      try {
        const before = await snapshot();
        const res = await start(A, { expected: id, reason: "Replan" });
        expect(res.error?.code).toBe("XX001");
        expect(await snapshot()).toEqual(before);
        expect((await current(A)).cycle).toMatchObject({ id, status: "current" });
      } finally {
        await db.exec("reset role");
        await db.exec(
          "drop trigger test_fail on public.cycle_commitments; drop function public.test_fail_commitments()"
        );
      }
    });
  });

  describe("snapshots", () => {
    it("keep the original title and outcomes when the subquest is renamed", async () => {
      await start(A);
      await sql(
        `update public.subquests set title = 'Renamed', outcome = 'New outcome' where id = '${ID.subquestA1}'`
      );
      const c = await current(A);
      expect(c.original?.commitments[0]).toMatchObject({
        title: "A sub 1",
        outcomes: ["Ship the pilot"],
        allocationMinutes: 300,
      });
    });

    it("survive deleting the subquest", async () => {
      await start(A);
      await sql(`delete from public.subquests where id = '${ID.subquestA2}'`);
      const c = await current(A);
      expect(c.original?.commitments).toHaveLength(2);
      expect(c.original?.commitments[1]).toMatchObject({ subquestId: ID.subquestA2, title: "A sub 2" });
    });

    it("go with the cycle, and the cycle with the user", async () => {
      await start(A);
      await sql(`delete from auth.users where id = '${A}'`);
      expect(await sql("select id from public.cycles")).toEqual([]);
      expect(await sql("select id from public.cycle_commitments")).toEqual([]);
    });
  });
});

describe("cycle tables", () => {
  const TABLES = ["cycles", "cycle_commitments", "cycle_revisions"] as const;

  // A has a replaced cycle with a revision, and a current one.
  async function setup() {
    const id = (await start(A)).rows[0].r.cycle!.id;
    await start(A, { expected: id, reason: "Replan" });
  }

  it.each(TABLES)("%s: another user reads nothing", async (table) => {
    await setup();
    expect((await sql(`select id from public.${table}`)).length).toBeGreaterThan(0);

    expect((await as(B, `select id from public.${table}`)).rows).toEqual([]);
    expect((await as(A, `select id from public.${table}`)).rows.length).toBeGreaterThan(0);
  });

  it.each(TABLES)("%s: nobody can write directly, and anon cannot read", async (table) => {
    await setup();
    const [{ id }] = await sql<{ id: string }>(`select id from public.${table} limit 1`);
    const statements = [
      `update public.${table} set owner_id = owner_id`,
      `delete from public.${table}`,
      `truncate public.${table}`,
    ];
    const inserts: Record<string, string> = {
      cycles: `insert into public.cycles (owner_id, cadence, start_date, review_date, timezone, available_minutes, status)
        values ('${A}', 'month', '2099-01-01', '2099-02-01', 'UTC', 100, 'replaced')`,
      cycle_commitments: `insert into public.cycle_commitments
        (owner_id, cycle_id, role, subquest_id, original_title, original_outcomes, allocation_minutes)
        select owner_id, id, 'secondary', gen_random_uuid(), 'x', array['y'], 5 from public.cycles limit 1`,
      cycle_revisions: `insert into public.cycle_revisions (owner_id, cycle_id, revision_no, kind, reason, plan)
        select owner_id, id, 99, 'change', 'x', '{}'::jsonb from public.cycles limit 1`,
    };

    for (const user of [A, B]) {
      for (const text of [...statements, inserts[table]]) {
        expect((await as(user, text)).error?.message, `${user} ${text}`).toMatch(/permission denied/);
      }
    }
    for (const text of [`select id from public.${table}`, inserts[table], ...statements]) {
      expect((await as(null, text)).error?.message, `anon ${text}`).toMatch(/permission denied/);
    }
    // Nothing was written.
    expect(await sql(`select id from public.${table} where id = $1`, [id])).toHaveLength(1);
  });

  it("makes nested rows share the parent's owner, even for a superuser", async () => {
    await start(A, { commitments: [primary()] });
    await db.exec("reset role");
    await expect(
      db.query(
        `insert into public.cycle_commitments
           (owner_id, cycle_id, role, subquest_id, original_title, original_outcomes, allocation_minutes)
         select '${B}', id, 'secondary', gen_random_uuid(), 'x', array['y'], 5 from public.cycles limit 1`
      )
    ).rejects.toMatchObject({ code: "23503" });
    await expect(
      db.query(
        `insert into public.cycle_revisions (owner_id, cycle_id, revision_no, kind, reason, plan)
         select '${B}', id, 1, 'change', 'x', '{}'::jsonb from public.cycles limit 1`
      )
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("refuses bad values the application never sends", async () => {
    await start(A);
    await db.exec("reset role");
    const tryRevision = (kind: string, reason: string, no = 5) =>
      db.query(
        `insert into public.cycle_revisions (owner_id, cycle_id, revision_no, kind, reason, plan)
         select owner_id, id, ${no}, '${kind}', $1, '{}'::jsonb from public.cycles limit 1`,
        [reason]
      );
    await expect(tryRevision("other", "x")).rejects.toMatchObject({ code: "23514" });
    await expect(tryRevision("change", "   ")).rejects.toMatchObject({ code: "23514" });
    await expect(tryRevision("change", "x".repeat(501))).rejects.toMatchObject({ code: "23514" });
    await tryRevision("early_review", "ok");
    await expect(tryRevision("early_review", "again", 5)).rejects.toMatchObject({ code: "23505" });
  });
});
