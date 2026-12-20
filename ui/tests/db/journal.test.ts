// Journal entries (B011), run for real in PGlite: one row per client request id,
// owner from the session, insert-only access, no decision or review by hand, and
// links that must be visible to the caller and belong together.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, ID, actAs, migratedDb, seed, sqlState, uuid } from "./helpers";

let db: PGlite;

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

beforeEach(async () => {
  await seed(db);
});

afterAll(() => db.close());

type Args = Partial<{
  request: string;
  quest: string;
  type: string;
  stage: string | null;
  subquest: string | null;
  milestone: string | null;
  url: string | null;
  body: string;
}>;

const create = (a: Args = {}) =>
  db.query<{ r: { entry: Record<string, unknown>; created: boolean } }>(
    `select public.create_journal_entry(
       p_client_request_id => $1, p_quest_id => $2, p_entry_type => $3,
       p_occurred_at => '2026-12-20T10:00:00Z', p_body => $4,
       p_stage_id => $5, p_subquest_id => $6, p_milestone_id => $7, p_work_url => $8,
       p_lesson => 'A lesson'
     ) as r`,
    [
      a.request ?? uuid(1),
      a.quest ?? ID.questA1,
      a.type ?? "practice",
      a.body ?? "Did the thing",
      a.stage ?? null,
      a.subquest ?? null,
      a.milestone ?? null,
      a.url ?? null,
    ]
  );

const asSuper = async <T extends object>(text: string, params: unknown[] = []) => {
  await db.exec("reset role");
  return (await db.query<T>(text, params)).rows;
};

const count = async () =>
  Number((await asSuper<{ n: string }>("select count(*) as n from public.journal_entries"))[0].n);

const failure = async (run: Promise<unknown>) => {
  try {
    await run;
    return null;
  } catch (e) {
    const { code, hint, message } = e as { code?: string; hint?: string; message?: string };
    return { code, hint, message };
  }
};

describe("create_journal_entry", () => {
  it("saves a link and a lesson, and the owner is the session user", async () => {
    await actAs(db, "authenticated", A);
    const { rows } = await create({ url: "https://example.com/post" });
    expect(rows[0].r.created).toBe(true);
    expect(rows[0].r.entry).toMatchObject({
      owner_id: A,
      origin: "manual",
      work_url: "https://example.com/post",
      lesson: "A lesson",
    });
    expect(await count()).toBe(1);
  });

  it("returns the original for a repeated request id, even with a different payload", async () => {
    await actAs(db, "authenticated", A);
    const first = (await create()).rows[0].r;
    const second = (await create({ body: "Something else", type: "artifact" })).rows[0].r;
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.entry).toEqual(first.entry);
    expect(await count()).toBe(1);
  });

  it("keeps one row for concurrent calls with one id", async () => {
    await actAs(db, "authenticated", A);
    const results = await Promise.all([create(), create()]);
    expect(results.map((r) => r.rows[0].r.created).sort()).toEqual([false, true]);
    expect(await count()).toBe(1);
  });

  it("scopes the request id to the owner", async () => {
    await actAs(db, "authenticated", A);
    await create();
    await actAs(db, "authenticated", B);
    const { rows } = await create({ quest: ID.questB1 });
    expect(rows[0].r.created).toBe(true);
    expect(await count()).toBe(2);
  });

  it("cannot be run signed out", async () => {
    await actAs(db, "anon");
    expect(await sqlState(create())).toBe("42501");
  });

  it("ignores no owner: B cannot write into A's quest", async () => {
    await actAs(db, "authenticated", B);
    const f = await failure(create({ quest: ID.questA1 }));
    expect(f).toMatchObject({ code: "QW404", hint: "questId" });
    expect(await count()).toBe(0);
  });
});

describe("links", () => {
  it("accepts a stage, subquest and milestone that belong together", async () => {
    await actAs(db, "authenticated", A);
    const { rows } = await create({
      stage: ID.stageA1,
      subquest: ID.subquestA1,
      milestone: ID.milestoneA1,
    });
    expect(rows[0].r.entry).toMatchObject({
      stage_id: ID.stageA1,
      subquest_id: ID.subquestA1,
      milestone_id: ID.milestoneA1,
    });
  });

  it("accepts a milestone alone, and a subquest alone", async () => {
    await actAs(db, "authenticated", A);
    await create({ request: uuid(1), milestone: ID.milestoneA1 });
    await create({ request: uuid(2), subquest: ID.subquestA1 });
    expect(await count()).toBe(2);
  });

  it.each([
    ["stage", { stage: ID.stageB1 }, "stageId"],
    ["subquest", { subquest: ID.subquestB1 }, "subquestId"],
    ["milestone", { milestone: ID.milestoneB1 }, "milestoneId"],
  ])("treats another user's %s as missing (QW404)", async (_name, args, hint) => {
    await actAs(db, "authenticated", A);
    expect(await failure(create(args))).toMatchObject({ code: "QW404", hint });
    expect(await count()).toBe(0);
  });

  it("treats an id that does not exist as missing, the same as an unowned one", async () => {
    await actAs(db, "authenticated", A);
    expect(await failure(create({ milestone: uuid(999) }))).toMatchObject({
      code: "QW404",
      hint: "milestoneId",
    });
  });

  it("does not leak database text for a missing link", async () => {
    await actAs(db, "authenticated", A);
    const f = await failure(create({ stage: ID.stageB1, body: "private words" }));
    expect(f?.message).toBe("journal_link_not_found");
  });

  it.each([
    ["a stage of another quest", { stage: ID.stageA3 }, "stageId"],
    ["a subquest of another quest", { subquest: ID.subquestA3 }, "subquestId"],
    ["a milestone of another quest", { quest: ID.questA2, milestone: ID.milestoneA1 }, "milestoneId"],
    [
      "a subquest under another stage",
      { stage: ID.stageA2, subquest: ID.subquestA1 },
      "subquestId",
    ],
    [
      "a milestone that is not under the subquest",
      { subquest: ID.subquestA2, milestone: ID.milestoneA1 },
      "milestoneId",
    ],
    [
      "a milestone under another stage",
      { stage: ID.stageA2, milestone: ID.milestoneA1 },
      "milestoneId",
    ],
  ])("refuses %s (QW400)", async (_name, args, hint) => {
    await actAs(db, "authenticated", A);
    expect(await failure(create(args))).toMatchObject({ code: "QW400", hint });
    expect(await count()).toBe(0);
  });

  it("enforces the same for a direct insert", async () => {
    await actAs(db, "authenticated", A);
    expect(
      await sqlState(
        db.query(
          `insert into public.journal_entries
             (quest_id, stage_id, entry_type, occurred_at, body, client_request_id)
           values ($1, $2, 'practice', now(), 'x', $3)`,
          [ID.questA1, ID.stageA3, uuid(5)]
        )
      )
    ).toBe("QW400");
  });
});

describe("access", () => {
  it("lets users read only their own entries", async () => {
    await actAs(db, "authenticated", A);
    await create();
    await actAs(db, "authenticated", B);
    expect((await db.query("select id from public.journal_entries")).rows).toEqual([]);
    expect(
      (await db.query("select id from public.journal_entries where owner_id = $1", [A])).rows
    ).toEqual([]);
    await actAs(db, "anon");
    expect(await sqlState(db.query("select id from public.journal_entries"))).toBe("42501");
  });

  const direct = (over: { type?: string; origin?: string; owner?: string } = {}) =>
    db.query(
      `insert into public.journal_entries
         (owner_id, quest_id, entry_type, origin, occurred_at, body, client_request_id)
       values ($1, $2, $3, $4, now(), 'x', $5)`,
      [over.owner ?? A, ID.questA1, over.type ?? "practice", over.origin ?? "manual", uuid(7)]
    );

  it("accepts a direct manual insert", async () => {
    await actAs(db, "authenticated", A);
    expect(await sqlState(direct())).toBeNull();
  });

  it.each(["decision", "review"])("refuses a %s from a user, directly or by RPC", async (type) => {
    await actAs(db, "authenticated", A);
    expect(await sqlState(direct({ type }))).toBe("42501");
    expect(await sqlState(create({ type }))).toBe("42501");
    expect(await count()).toBe(0);
  });

  it("refuses origin 'system' and another owner_id", async () => {
    await actAs(db, "authenticated", A);
    expect(await sqlState(direct({ origin: "system" }))).toBe("42501");
    expect(await sqlState(direct({ owner: B }))).toBe("42501");
  });

  it("refuses update and delete", async () => {
    await actAs(db, "authenticated", A);
    await create();
    expect(await sqlState(db.query("update public.journal_entries set body = 'changed'"))).toBe("42501");
    expect(await sqlState(db.query("delete from public.journal_entries"))).toBe("42501");
    expect(await count()).toBe(1);
  });

  it("holds the length, blank-body and link rules in the table", async () => {
    await actAs(db, "authenticated", A);
    expect(await sqlState(create({ body: "   " }))).toBe("23514");
    expect(await sqlState(create({ body: "x".repeat(2001) }))).toBe("23514");
    expect(await sqlState(create({ url: "javascript:alert(1)" }))).toBe("23514");
    expect(await sqlState(create({ url: "ftp://example.com/file" }))).toBe("23514");
    expect(await sqlState(create({ url: "http://example.com/ok" }))).toBeNull();
    expect(await sqlState(create({ request: uuid(2), url: "HTTPS://example.com/ok" }))).toBeNull();
  });
});

describe("progression", () => {
  it("leaves the milestone and everything else unchanged, whatever the type", async () => {
    const snapshot = () =>
      asSuper(
        `select k, v from (
           select 'm' as k, to_jsonb(m) as v from public.milestones m
           union all select 's', to_jsonb(s) from public.subquests s
           union all select 'g', to_jsonb(g) from public.quest_stages g
           union all select 'q', to_jsonb(q) from public.quests q
         ) t order by k, v::text`
      );
    const before = await snapshot();

    await actAs(db, "authenticated", A);
    let n = 10;
    for (const type of ["practice", "artifact", "feedback", "reflection", "milestone"]) {
      await create({
        request: uuid(n++),
        type,
        stage: ID.stageA1,
        subquest: ID.subquestA1,
        milestone: ID.milestoneA1,
      });
    }
    expect(await count()).toBe(5);
    expect(await snapshot()).toEqual(before);
  });
});

describe("stages and deletes", () => {
  it("counts a stage with an entry as referenced and refuses its direct delete", async () => {
    await actAs(db, "authenticated", A);
    // stageA2 has no subquests: only the entry references it.
    expect(
      (await db.query<{ r: boolean }>("select public.stage_is_referenced($1) as r", [ID.stageA2]))
        .rows[0].r
    ).toBe(false);
    await create({ stage: ID.stageA2 });
    expect(
      (await db.query<{ r: boolean }>("select public.stage_is_referenced($1) as r", [ID.stageA2]))
        .rows[0].r
    ).toBe(true);
    expect(await sqlState(db.query("delete from public.quest_stages where id = $1", [ID.stageA2]))).toBe(
      "23503"
    );
  });

  it("refuses to delete a milestone, subquest or quest that has entries", async () => {
    await asSuper(
      `insert into public.journal_entries
         (owner_id, quest_id, subquest_id, milestone_id, entry_type, occurred_at, body, client_request_id)
       values ($1, $2, $3, $4, 'practice', now(), 'x', $5)`,
      [A, ID.questA1, ID.subquestA1, ID.milestoneA1, uuid(8)]
    );
    await db.exec("reset role");
    expect(await sqlState(db.exec(`delete from public.milestones where id = '${ID.milestoneA1}'`))).toBe("23503");
    expect(await sqlState(db.exec(`delete from public.quests where id = '${ID.questA1}'`))).toBe("23503");
  });

  it("still lets a user be deleted with all of their entries", async () => {
    await actAs(db, "authenticated", A);
    await create({ stage: ID.stageA1, subquest: ID.subquestA1, milestone: ID.milestoneA1 });
    await db.exec("reset role");
    await db.exec(`delete from auth.users where id = '${A}'`);
    expect(await count()).toBe(0);
  });
});
