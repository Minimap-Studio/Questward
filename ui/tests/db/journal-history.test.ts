// The journal history and the resume point (B012), run for real in PGlite as signed-in
// users: the resume point follows the order notes were SAVED, not when they happened;
// deleting its source never falls back to an older note; replace and clear are atomic
// and version-checked; paging by (occurred_at, created_at, id) never repeats or skips.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, ID, actAs, migratedDb, seed, uuid } from "./helpers";

const STALE = "QW002";
const NOT_FOUND = "QW404";
const INVALID = "QW400";

let db: PGlite;

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

beforeEach(async () => {
  await seed(db);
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

let counter = 0;

/** Inserts an entry as the superuser, the way any write path (dashboard, import) could. */
async function entry(o: {
  quest?: string;
  stage?: string | null;
  subquest?: string | null;
  owner?: string;
  type?: string;
  occurred?: string;
  created?: string;
  resume?: string | null;
  body?: string;
  id?: string;
}) {
  counter += 1;
  const id = o.id ?? uuid(5000 + counter);
  await sql(
    `insert into public.journal_entries
       (id, owner_id, quest_id, stage_id, subquest_id, entry_type, occurred_at, created_at,
        body, resume_note, client_request_id)
     values ($1, $2, $3, $4, $5, $6, $7, coalesce($8::timestamptz, now()), $9, $10, gen_random_uuid())`,
    [
      id,
      o.owner ?? A,
      o.quest ?? ID.questA1,
      o.stage === undefined ? ID.stageA1 : o.stage,
      o.subquest === undefined ? ID.subquestA1 : o.subquest,
      o.type ?? "reflection",
      o.occurred ?? "2026-12-20T10:00:00Z",
      o.created ?? null,
      o.body ?? `Entry ${counter}`,
      o.resume ?? null,
    ]
  );
  return id;
}

const point = async (subquest = ID.subquestA1) =>
  (await sql<{ note: string | null; version: string; source_entry_id: string | null }>(
    "select note, version::text as version, source_entry_id from public.subquest_resume_points where subquest_id = $1",
    [subquest]
  ))[0] ?? null;

const getPoint = async (user: string, subquest = ID.subquestA1) =>
  as<{ r: { note: string | null; version: number; updatedAt: string | null } }>(
    user,
    "select public.get_resume_point($1) as r",
    [subquest]
  );

const replace = (user: string, note: string | null, version: number, subquest = ID.subquestA1) =>
  as<{ r: any }>(user, "select public.replace_resume_note($1, $2, $3) as r", [subquest, note, version]);

const clear = (user: string, version: number, subquest = ID.subquestA1) =>
  as<{ r: any }>(user, "select public.clear_resume_note($1, $2) as r", [subquest, version]);

const page = (
  user: string,
  o: { quest?: string; limit?: number; cursor?: { occurredAt: string; createdAt: string; id: string } | null } = {}
) =>
  as<{ r: { entries: any[]; nextCursor: { occurredAt: string; createdAt: string; id: string } | null } }>(
    user,
    "select public.list_journal($1, $2, $3, $4, $5) as r",
    [o.quest ?? ID.questA1, o.limit ?? 20, o.cursor?.occurredAt ?? null, o.cursor?.createdAt ?? null, o.cursor?.id ?? null]
  );

describe("the resume point follows the order notes were saved", () => {
  it("starts empty, as version 0", async () => {
    const result = await getPoint(A);
    expect(result.rows[0].r).toEqual({ note: null, version: 0, updatedAt: null });
  });

  it("takes the note of an entry saved with one", async () => {
    const id = await entry({ resume: "Continue the caching analogy" });
    expect(await point()).toMatchObject({ note: "Continue the caching analogy", version: "1", source_entry_id: id });
  });

  it("ignores an entry saved with no note, or a blank one, however recent it says it is", async () => {
    await entry({ resume: "Keep this", occurred: "2026-12-01T10:00:00Z" });
    await entry({ occurred: "2026-12-25T10:00:00Z" });
    await entry({ resume: "   ", occurred: "2026-12-26T10:00:00Z" });
    expect(await point()).toMatchObject({ note: "Keep this", version: "1" });
  });

  it("is not replaced by a backdated practice note saved without a resume note", async () => {
    await entry({ resume: "Newest instruction", occurred: "2026-12-20T10:00:00Z" });
    await entry({ type: "practice", occurred: "2026-01-01T10:00:00Z" });
    expect(await point()).toMatchObject({ note: "Newest instruction", version: "1" });
  });

  it("is replaced by a backdated entry that was saved later WITH a note", async () => {
    await entry({ resume: "First", occurred: "2026-12-20T10:00:00Z" });
    await entry({ resume: "Saved later, about an earlier day", occurred: "2026-01-01T10:00:00Z" });
    expect(await point()).toMatchObject({ note: "Saved later, about an earlier day", version: "2" });
  });

  it("keeps one point per project, and entries without a project do not touch any", async () => {
    await entry({ resume: "For one", subquest: ID.subquestA1 });
    await entry({ resume: "For two", subquest: ID.subquestA2 });
    await entry({ resume: "For none", subquest: null });
    expect(await point(ID.subquestA1)).toMatchObject({ note: "For one" });
    expect(await point(ID.subquestA2)).toMatchObject({ note: "For two" });
    expect(await sql("select subquest_id from public.subquest_resume_points")).toHaveLength(2);
  });

  describe("editing and deleting entries", () => {
    it("is unchanged when other fields of an old entry are edited", async () => {
      const old = await entry({ resume: "Old note", occurred: "2026-01-01T10:00:00Z" });
      await entry({ resume: "Current note" });
      const before = await point();

      await sql("update public.journal_entries set body = 'Edited', lesson = 'New lesson' where id = $1", [old]);
      await sql("update public.journal_entries set resume_note = resume_note where id = $1", [old]);
      expect(await point()).toEqual(before);
    });

    it("moves to an entry whose resume note is actually changed", async () => {
      const id = await entry({ resume: "Before" });
      await sql("update public.journal_entries set resume_note = 'After' where id = $1", [id]);
      expect(await point()).toMatchObject({ note: "After", version: "2", source_entry_id: id });
    });

    it("empties when the note is taken off the entry that supplied it, but not off another", async () => {
      const old = await entry({ resume: "Older" });
      const current = await entry({ resume: "Current" });
      await sql("update public.journal_entries set resume_note = null where id = $1", [old]);
      expect(await point()).toMatchObject({ note: "Current", version: "2" });
      await sql("update public.journal_entries set resume_note = null where id = $1", [current]);
      expect(await point()).toMatchObject({ note: null, source_entry_id: null, version: "3" });
    });

    it("empties when the source entry is deleted, with no fallback to an older note", async () => {
      await entry({ resume: "Older note that must not come back" });
      const current = await entry({ resume: "Current note" });
      await sql("delete from public.journal_entries where id = $1", [current]);

      expect(await point()).toMatchObject({ note: null, source_entry_id: null, version: "3" });
      expect((await getPoint(A)).rows[0].r).toMatchObject({ note: null, version: 3 });
      // The deleted text is nowhere the API reads.
      const everywhere = JSON.stringify([
        (await getPoint(A)).rows[0].r,
        (await page(A)).rows[0].r,
        await sql("select * from public.subquest_resume_points"),
      ]);
      expect(everywhere).not.toContain("Current note");
    });

    it("is untouched when an entry that did not supply the note is deleted", async () => {
      const old = await entry({ resume: "Older" });
      await entry({ resume: "Current" });
      await sql("delete from public.journal_entries where id = $1", [old]);
      expect(await point()).toMatchObject({ note: "Current", version: "2" });
    });
  });

  it("is backfilled from existing entries by save time, not by occurred_at", async () => {
    // Entries first, as an older database would have them, then the migration's backfill.
    await entry({ resume: "Saved first, happened last", occurred: "2026-12-30T10:00:00Z", created: "2026-12-01T10:00:00Z" });
    await entry({ resume: "Saved last, happened first", occurred: "2026-01-01T10:00:00Z", created: "2026-12-02T10:00:00Z" });
    await sql("delete from public.subquest_resume_points");
    await sql(
      `insert into public.subquest_resume_points (subquest_id, owner_id, source_entry_id, note, version)
       select distinct on (e.subquest_id) e.subquest_id, e.owner_id, e.id, nullif(btrim(e.resume_note), ''), 1
       from public.journal_entries e
       where e.subquest_id is not null and nullif(btrim(e.resume_note), '') is not null
       order by e.subquest_id, e.created_at desc, e.id desc`
    );
    expect(await point()).toMatchObject({ note: "Saved last, happened first" });
  });
});

describe("replace_resume_note", () => {
  it("adds a dated entry carrying the note, and the point follows", async () => {
    const result = await replace(A, "  Continue the caching analogy  ", 0);
    expect(result.error).toBeNull();
    expect(result.rows[0].r).toMatchObject({ note: "Continue the caching analogy", version: 1 });

    const entries = await sql("select * from public.journal_entries");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      entry_type: "reflection",
      origin: "manual",
      body: "Continue the caching analogy",
      resume_note: "Continue the caching analogy",
      owner_id: A,
      quest_id: ID.questA1,
      stage_id: ID.stageA1,
      subquest_id: ID.subquestA1,
    });
  });

  it("keeps earlier notes in the journal: each replacement is a new entry", async () => {
    await replace(A, "First", 0);
    await replace(A, "Second", 1);
    const result = await replace(A, "Third", 2);
    expect(result.rows[0].r).toMatchObject({ note: "Third", version: 3 });
    const notes = await sql("select resume_note from public.journal_entries order by created_at, id");
    expect(notes.map((n: any) => n.resume_note).sort()).toEqual(["First", "Second", "Third"]);
  });

  it("refuses a stale version, and changes nothing", async () => {
    await replace(A, "First", 0);
    for (const version of [0, 2, 99]) {
      expect((await replace(A, "Too late", version)).error?.code).toBe(STALE);
    }
    expect(await point()).toMatchObject({ note: "First", version: "1" });
    expect(await sql("select id from public.journal_entries")).toHaveLength(1);
  });

  it("leaves no point row behind when the first replace is refused", async () => {
    expect((await replace(A, "Nope", 5)).error?.code).toBe(STALE);
    expect(await sql("select subquest_id from public.subquest_resume_points")).toEqual([]);
  });

  it.each([
    ["a blank note", "   "],
    ["no note", null],
    ["a note over 1000 characters", "x".repeat(1001)],
  ])("is invalid for %s, and changes nothing", async (_label, note) => {
    expect((await replace(A, note, 0)).error?.code).toBe(INVALID);
    expect((await replace(A, "ok", -1)).error?.code).toBe(INVALID);
    expect(await sql("select id from public.journal_entries")).toEqual([]);
    expect(await sql("select subquest_id from public.subquest_resume_points")).toEqual([]);
  });

  it("takes exactly 1000 characters", async () => {
    expect((await replace(A, "x".repeat(1000), 0)).error).toBeNull();
  });

  it("is not found for another user's project and a missing one, and writes nothing", async () => {
    expect((await replace(B, "Mine now", 0, ID.subquestA1)).error?.code).toBe(NOT_FOUND);
    expect((await replace(A, "Nothing", 0, uuid(999))).error?.code).toBe(NOT_FOUND);
    expect(await sql("select id from public.journal_entries")).toEqual([]);
    expect(await sql("select subquest_id from public.subquest_resume_points")).toEqual([]);
  });

  it("is refused for anon", async () => {
    expect((await replace(null as unknown as string, "x", 0)).error?.message).toMatch(/permission denied/);
  });

  it("rolls everything back if the entry cannot be saved", async () => {
    // A note the journal's own check refuses cannot get that far, so break the insert
    // another way: a trigger that always fails.
    await sql(`create function public.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$`);
    await sql("create trigger boom before insert on public.journal_entries for each row execute function public.boom()");
    try {
      expect((await replace(A, "Doomed", 0)).error).not.toBeNull();
      expect(await sql("select subquest_id from public.subquest_resume_points")).toEqual([]);
      expect(await sql("select id from public.journal_entries")).toEqual([]);
    } finally {
      await sql("drop trigger boom on public.journal_entries");
      await sql("drop function public.boom()");
    }
  });
});

describe("clear_resume_note", () => {
  it("empties only the point, keeps every entry, and bumps the version", async () => {
    await replace(A, "Current", 0);
    const result = await clear(A, 1);
    expect(result.rows[0].r).toMatchObject({ note: null, version: 2 });
    expect(await point()).toMatchObject({ note: null, source_entry_id: null, version: "2" });
    expect(await sql("select id from public.journal_entries")).toHaveLength(1);
  });

  it("does not bring back an older note", async () => {
    await replace(A, "Older", 0);
    await replace(A, "Current", 1);
    await clear(A, 2);
    expect((await getPoint(A)).rows[0].r).toMatchObject({ note: null, version: 3 });
  });

  it("refuses a stale version", async () => {
    await replace(A, "Current", 0);
    expect((await clear(A, 0)).error?.code).toBe(STALE);
    expect(await point()).toMatchObject({ note: "Current", version: "1" });
  });

  it("is a no-op, not an error, when there is nothing to clear", async () => {
    const result = await clear(A, 0);
    expect(result.error).toBeNull();
    expect(result.rows[0].r).toMatchObject({ note: null, version: 0 });
  });

  it("is not found for another user's project, and invalid for a bad version", async () => {
    await replace(A, "Mine", 0);
    expect((await clear(B, 1)).error?.code).toBe(NOT_FOUND);
    expect((await clear(A, -1)).error?.code).toBe(INVALID);
    expect(await point()).toMatchObject({ note: "Mine", version: "1" });
  });

  it("lets a later replace start from the cleared version", async () => {
    await replace(A, "One", 0);
    await clear(A, 1);
    expect((await replace(A, "Two", 2)).rows[0].r).toMatchObject({ note: "Two", version: 3 });
  });
});

describe("get_resume_point", () => {
  it("is not found for another user's project, and for a missing one", async () => {
    await replace(A, "Mine", 0);
    expect((await getPoint(B)).error?.code).toBe(NOT_FOUND);
    expect((await getPoint(A, uuid(998))).error?.code).toBe(NOT_FOUND);
  });
});

describe("list_journal", () => {
  it("is not found for another user's quest and a missing one, never an empty list", async () => {
    await entry({});
    expect((await page(B)).error?.code).toBe(NOT_FOUND);
    expect((await page(A, { quest: uuid(997) })).error?.code).toBe(NOT_FOUND);
    expect((await page(null as unknown as string)).error?.message).toMatch(/permission denied/);
  });

  it("is an empty list for a quest of yours with no entries", async () => {
    expect((await page(A)).rows[0].r).toEqual({ entries: [], nextCursor: null });
  });

  it("orders by when it happened, then when it was saved, then id, all newest first", async () => {
    const t = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00Z`;
    const a = await entry({ id: uuid(1), occurred: t(10), created: t(1) });
    const b = await entry({ id: uuid(2), occurred: t(12), created: t(1) });
    const c = await entry({ id: uuid(3), occurred: t(10), created: t(2) });
    const d = await entry({ id: uuid(4), occurred: t(10), created: t(2) });
    const { entries } = (await page(A)).rows[0].r;
    expect(entries.map((e) => e.id)).toEqual([b, d, c, a]);
  });

  it("includes entries from earlier stages and from paused and inactive projects", async () => {
    await sql("update public.subquests set status = 'paused' where id = $1", [ID.subquestA1]);
    const old = await entry({ stage: ID.stageA2, subquest: null });
    const paused = await entry({ subquest: ID.subquestA1 });
    const backlog = await entry({ subquest: ID.subquestA2 });
    const ids = (await page(A)).rows[0].r.entries.map((e) => e.id);
    expect(ids.sort()).toEqual([old, paused, backlog].sort());
  });

  it("leaves entries and the resume note unchanged when a project is paused then resumed", async () => {
    await replace(A, "Pick up here", 0);
    await entry({ type: "feedback", body: "A discovery", subquest: ID.subquestA1 });
    const before = (await page(A)).rows[0].r.entries;
    await sql("update public.subquests set status = 'paused' where id = $1", [ID.subquestA1]);
    await sql("update public.subquests set status = 'backlog' where id = $1", [ID.subquestA1]);
    expect((await page(A)).rows[0].r.entries).toEqual(before);
    expect(await point()).toMatchObject({ note: "Pick up here", version: "1" });
  });

  it("returns what the entry shows, with the titles of its parents", async () => {
    await sql(
      `insert into public.journal_entries
         (owner_id, quest_id, stage_id, subquest_id, milestone_id, entry_type, occurred_at, body,
          work_url, work_status, contribution, result, lesson, resume_note, client_request_id)
       values ($1, $2, $3, $4, $5, 'artifact', '2026-12-20T10:00:00.123456Z', 'Body', 'https://example.com',
               'published', 'Mine', 'Result', 'Lesson', 'Resume', gen_random_uuid())`,
      [A, ID.questA1, ID.stageA1, ID.subquestA1, ID.milestoneA1]
    );
    const [e] = (await page(A)).rows[0].r.entries;
    expect(e).toMatchObject({
      entryType: "artifact",
      origin: "manual",
      occurredAt: "2026-12-20T10:00:00.123456Z",
      body: "Body",
      workUrl: "https://example.com",
      workStatus: "published",
      contribution: "Mine",
      result: "Result",
      lesson: "Lesson",
      resumeNote: "Resume",
      stage: { id: ID.stageA1, title: "A stage 1" },
      subquest: { id: ID.subquestA1 },
      milestone: { id: ID.milestoneA1, title: "A milestone" },
    });
    expect(e.subquest.title).toEqual(expect.any(String));
  });

  it("gives a null title, never old content, for a parent that is gone", async () => {
    const id = await entry({ stage: ID.stageA2, subquest: null });
    // Foreign keys stop this in normal use. A superuser dropping the parent shows what
    // the read does when one is missing.
    await sql("alter table public.journal_entries drop constraint journal_entries_stage_fkey");
    await sql("alter table public.quest_stages disable trigger user");
    try {
      await sql("delete from public.quest_stages where id = $1", [ID.stageA2]);
      const found = (await page(A)).rows[0].r.entries.find((e) => e.id === id);
      expect(found.stage).toEqual({ id: ID.stageA2, title: null });
    } finally {
      await sql("alter table public.quest_stages enable trigger user");
      await sql(
        `alter table public.journal_entries add constraint journal_entries_stage_fkey
           foreign key (stage_id, quest_id) references public.quest_stages (id, quest_id) not valid`
      );
    }
  });

  it("omits nothing but returns no other users' parents' titles", async () => {
    await entry({ stage: null, subquest: null });
    const [e] = (await page(A)).rows[0].r.entries;
    expect(e.stage).toBeNull();
    expect(e.subquest).toBeNull();
    expect(e.milestone).toBeNull();
  });

  describe("paging", () => {
    const SAME = "2026-12-20T10:00:00Z";

    async function seedTied(count: number, occurred = SAME, created = "2026-12-20T11:00:00Z") {
      const ids: string[] = [];
      for (let i = 0; i < count; i++) ids.push(await entry({ id: uuid(100 + i), occurred, created }));
      return ids;
    }

    async function readAll(limit: number) {
      const seen: string[] = [];
      let cursor: any = null;
      for (let guard = 0; guard < 50; guard++) {
        const { entries, nextCursor } = (await page(A, { limit, cursor })).rows[0].r;
        seen.push(...entries.map((e) => e.id));
        if (!nextCursor) return seen;
        cursor = nextCursor;
      }
      throw new Error("paging did not end");
    }

    it("returns each entry exactly once across pages, even when every timestamp is equal", async () => {
      const ids = await seedTied(7);
      const seen = await readAll(3);
      expect(seen).toHaveLength(7);
      expect(new Set(seen).size).toBe(7);
      expect([...seen].sort()).toEqual([...ids].sort());
      // Newest first: ids descending when the timestamps tie.
      expect(seen).toEqual([...ids].sort().reverse());
    });

    it("pages by 20 by default and says there is more only when there is", async () => {
      await seedTied(21);
      const first = (await page(A)).rows[0].r;
      expect(first.entries).toHaveLength(20);
      expect(first.nextCursor).not.toBeNull();
      const second = (await page(A, { cursor: first.nextCursor })).rows[0].r;
      expect(second.entries).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
    });

    it("has no next page for exactly one full page", async () => {
      await seedTied(3);
      expect((await page(A, { limit: 3 })).rows[0].r.nextCursor).toBeNull();
    });

    it("keeps microseconds in the cursor: entries a microsecond apart are neither repeated nor skipped", async () => {
      const ids: string[] = [];
      for (let i = 0; i < 6; i++) {
        ids.push(await entry({ id: uuid(200 + i), occurred: `2026-12-20T10:00:00.00000${i}Z`, created: `2026-12-20T11:00:00.00000${i}Z` }));
      }
      const seen = await readAll(2);
      expect(seen).toEqual([...ids].reverse());
      const { nextCursor } = (await page(A, { limit: 2 })).rows[0].r;
      expect(nextCursor!.occurredAt).toBe("2026-12-20T10:00:00.000004Z");
      expect(nextCursor!.createdAt).toBe("2026-12-20T11:00:00.000004Z");
    });

    it("does not repeat anything when an entry is added between pages", async () => {
      const ids = await seedTied(6);
      const first = (await page(A, { limit: 3 })).rows[0].r;
      const added = await entry({ occurred: "2026-12-30T10:00:00Z" }); // newer than everything
      const second = (await page(A, { limit: 3, cursor: first.nextCursor })).rows[0].r;
      const seen = [...first.entries, ...second.entries].map((e) => e.id);
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).not.toContain(added);
      expect([...seen].sort()).toEqual([...ids].sort());
    });

    it("rejects a bad limit and a half-given or malformed cursor", async () => {
      await seedTied(2);
      for (const limit of [0, 51, -1]) expect((await page(A, { limit })).error?.code).toBe(INVALID);
      const half = await as(A, "select public.list_journal($1, 20, $2, null, null)", [ID.questA1, SAME]);
      expect(half.error?.code).toBe(INVALID);
      const bad = await as(A, "select public.list_journal($1, 20, 'not a time', 'x', $2)", [ID.questA1, uuid(1)]);
      expect(bad.error?.code).toMatch(/^22/);
    });

    it("never pages into another quest, or another user's entries", async () => {
      await entry({ quest: ID.questA2, stage: ID.stageA3, subquest: ID.subquestA3 });
      await entry({ owner: B, quest: ID.questB1, stage: ID.stageB1, subquest: ID.subquestB1 });
      const mine = await entry({});
      expect((await page(A)).rows[0].r.entries.map((e) => e.id)).toEqual([mine]);
    });
  });
});

describe("subquest_resume_points table", () => {
  it("is invisible to other users and cannot be written by anyone through the API", async () => {
    await replace(A, "Mine", 0);
    expect((await as(B, "select subquest_id from public.subquest_resume_points")).rows).toEqual([]);
    expect((await as(A, "select subquest_id from public.subquest_resume_points")).rows).toHaveLength(1);

    for (const user of [A, B, null]) {
      for (const text of [
        "update public.subquest_resume_points set note = 'Forged'",
        "delete from public.subquest_resume_points",
        "truncate public.subquest_resume_points",
        `insert into public.subquest_resume_points (subquest_id) values ('${ID.subquestA2}')`,
      ]) {
        expect((await as(user, text)).error?.message, `${user} ${text}`).toMatch(/permission denied/);
      }
    }
    expect(await point()).toMatchObject({ note: "Mine" });
  });

  it("cannot be forged by running the trigger or lock functions directly", async () => {
    for (const text of [
      `select public.lock_resume_point('${ID.subquestA1}', '${A}', 0)`,
      "select public.journal_resume_sync()",
    ]) {
      expect((await as(A, text)).error?.message, text).toMatch(/permission denied/);
    }
  });

  it("makes the point's owner the project's owner, even for a superuser", async () => {
    await expect(
      sql(`insert into public.subquest_resume_points (subquest_id, owner_id, note, version)
           values ($1, $2, 'x', 1)`, [ID.subquestA1, B])
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("refuses a source with no note, and a blank or over-long note", async () => {
    for (const [note, source] of [
      [null, uuid(1)],
      ["   ", null],
      ["x".repeat(1001), null],
    ] as const) {
      await expect(
        sql(`insert into public.subquest_resume_points (subquest_id, owner_id, note, source_entry_id)
             values ($1, $2, $3, $4)`, [ID.subquestA1, A, note, source])
      ).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("goes away with its project and its user", async () => {
    await replace(A, "Mine", 0);
    await sql("delete from auth.users where id = $1", [A]);
    expect(await sql("select subquest_id from public.subquest_resume_points")).toEqual([]);
  });
});
