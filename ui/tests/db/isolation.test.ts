// Row-level security on every slice 1 table and view: user A's rows are
// invisible and untouchable to user B, and anon can do nothing.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, ID, actAs, migratedDb, seed } from "./helpers";

let db: PGlite;

// For each table: one of A's row ids, and an insert that is valid for A.
// readOnly tables are written only through functions (B004), never by clients.
const TABLES: { table: string; rowId: string; insertForA: string; readOnly?: boolean }[] = [
  {
    table: "quests",
    rowId: ID.questA1,
    insertForA: `insert into public.quests (owner_id, title) values ('${A}', 'New')`,
  },
  {
    table: "quest_stages",
    // Not stageA1: it has subquests, so it cannot be deleted.
    rowId: ID.stageA2,
    insertForA: `insert into public.quest_stages (owner_id, quest_id, title, position)
      values ('${A}', '${ID.questA1}', 'New', 9)`,
  },
  {
    table: "stage_criteria",
    rowId: ID.criterionA1,
    insertForA: `insert into public.stage_criteria (owner_id, stage_id, description, position)
      values ('${A}', '${ID.stageA1}', 'New', 9)`,
  },
  {
    table: "skills",
    rowId: ID.skillA1,
    insertForA: `insert into public.skills (owner_id, name) values ('${A}', 'New')`,
  },
  {
    table: "stage_skills",
    rowId: ID.stageSkillA1,
    insertForA: `insert into public.stage_skills (owner_id, stage_id, skill_id)
      values ('${A}', '${ID.stageA2}', '${ID.skillA1}')`,
  },
  {
    table: "evidence_links",
    rowId: ID.evidenceA1,
    insertForA: `insert into public.evidence_links (owner_id, label, stage_id)
      values ('${A}', 'New', '${ID.stageA2}')`,
  },
  {
    table: "subquests",
    readOnly: true,
    rowId: ID.subquestA1,
    insertForA: `insert into public.subquests (owner_id, quest_id, stage_id, title, outcome)
      values ('${A}', '${ID.questA1}', '${ID.stageA1}', 'New', 'Outcome')`,
  },
  {
    table: "subquest_dependencies",
    rowId: ID.dependencyA1,
    insertForA: `insert into public.subquest_dependencies (owner_id, subquest_id, depends_on_id)
      values ('${A}', '${ID.subquestA3}', '${ID.subquestA1}')`,
  },
  {
    table: "milestones",
    readOnly: true,
    rowId: ID.milestoneA1,
    insertForA: `insert into public.milestones (owner_id, subquest_id, title, outcome, position)
      values ('${A}', '${ID.subquestA1}', 'New', 'Outcome', 9)`,
  },
];

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

beforeEach(async () => {
  await seed(db);
});

afterAll(() => db.close());

describe("row-level security configuration", () => {
  it("is enabled on every table in public", async () => {
    await db.exec("reset role");
    const { rows } = await db.query<{ relname: string }>(
      `select relname from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'r'
         and not relrowsecurity`
    );
    expect(rows).toEqual([]);
  });

  it("covers the tables this suite checks", async () => {
    await db.exec("reset role");
    const { rows } = await db.query<{ relname: string }>(
      `select relname from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'r'
       order by relname`
    );
    // subquest_decisions (B004), commitment_state and decision_events (B005) are
    // read-only for clients, so tests/db/subquests.test.ts and
    // tests/db/commitments.test.ts cover them instead. journal_entries is
    // insert-only for clients, so tests/db/journal.test.ts does. routines and
    // routine_revisions (B010) are read-only for clients: tests/db/routines.test.ts.
    expect(rows.map((row) => row.relname)).toEqual(
      [
        ...TABLES.map((entry) => entry.table),
        "subquest_decisions",
        "commitment_state",
        "decision_events",
        "cycles",
        "cycle_commitments",
        "cycle_revisions",
        "journal_entries",
        "routines",
        "routine_revisions",
      ].sort()
    );
  });

  it("makes every view in public obey the caller's row-level security", async () => {
    await db.exec("reset role");
    const { rows } = await db.query<{ relname: string; reloptions: string[] }>(
      `select relname, reloptions from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'v'`
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.reloptions).toContain("security_invoker=true");
    }
  });

  it("gives every policy to authenticated only, scoped to owner_id", async () => {
    await db.exec("reset role");
    const { rows } = await db.query<{
      tablename: string;
      roles: string;
      qual: string | null;
      with_check: string | null;
    }>(
      `select tablename, roles::text, qual, with_check from pg_policies
       where schemaname = 'public'`
    );
    // Four per writable table; one (select) per read-only table and the three
    // read-only tables outside TABLES (subquest_decisions, commitment_state,
    // decision_events, and B006's three cycle tables, and B010's two routine tables);
    // two (select, insert) for journal entries.
    const readOnly = TABLES.filter((entry) => entry.readOnly).length;
    expect(rows.length).toBe((TABLES.length - readOnly) * 4 + readOnly + 8 + 2);
    for (const row of rows) {
      expect(row.roles).toBe("{authenticated}");
      expect(`${row.qual}${row.with_check}`).toMatch(/owner_id/);
    }
  });
});

describe.each(TABLES)("$table", ({ table, rowId, insertForA, readOnly }) => {
  it("lets the owner read their row", async () => {
    await actAs(db, "authenticated", A);

    const read = await db.query(`select id from public.${table} where id = $1`, [
      rowId,
    ]);
    expect(read.rows).toEqual([{ id: rowId }]);
  });

  it.skipIf(!readOnly)("denies the owner direct writes", async () => {
    await actAs(db, "authenticated", A);
    await expect(db.query(insertForA)).rejects.toThrow(/permission denied/);
    await expect(
      db.query(`update public.${table} set updated_at = now() where id = $1`, [rowId])
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.query(`delete from public.${table} where id = $1`, [rowId])
    ).rejects.toThrow(/permission denied/);
  });

  it.skipIf(readOnly)("lets the owner write their row", async () => {
    await actAs(db, "authenticated", A);

    expect((await db.query(insertForA)).affectedRows).toBe(1);
    const updated = await db.query(
      `update public.${table} set updated_at = now() where id = $1`,
      [rowId]
    );
    expect(updated.affectedRows).toBe(1);
    const deleted = await db.query(`delete from public.${table} where id = $1`, [
      rowId,
    ]);
    expect(deleted.affectedRows).toBe(1);
  });

  it.skipIf(!readOnly)("hides the row from another user's select", async () => {
    await actAs(db, "authenticated", B);
    const read = await db.query(`select id from public.${table} where owner_id = $1`, [A]);
    expect(read.rows).toEqual([]);
  });

  it.skipIf(readOnly)("hides the row from another user's select, update and delete", async () => {
    await actAs(db, "authenticated", B);

    const read = await db.query(`select id from public.${table} where owner_id = $1`, [A]);
    expect(read.rows).toEqual([]);
    const updated = await db.query(
      `update public.${table} set updated_at = now() where id = $1`,
      [rowId]
    );
    expect(updated.affectedRows).toBe(0);
    const deleted = await db.query(`delete from public.${table} where id = $1`, [
      rowId,
    ]);
    expect(deleted.affectedRows).toBe(0);

    await db.exec("reset role");
    const still = await db.query(`select id from public.${table} where id = $1`, [
      rowId,
    ]);
    expect(still.rows).toEqual([{ id: rowId }]);
  });

  it.skipIf(readOnly)("stops another user inserting a row owned by A", async () => {
    await actAs(db, "authenticated", B);

    await expect(db.query(insertForA)).rejects.toThrow(/row-level security/);
  });

  it.skipIf(readOnly)("stops the owner handing a row to another user", async () => {
    await actAs(db, "authenticated", A);

    await expect(
      db.query(`update public.${table} set owner_id = $1 where id = $2`, [B, rowId])
    ).rejects.toThrow(/owner_id cannot be changed/);
  });

  it.each([
    ["select", (t: string) => `select * from public.${t}`],
    ["update", (t: string) => `update public.${t} set updated_at = now()`],
    ["delete", (t: string) => `delete from public.${t}`],
    ["truncate", (t: string) => `truncate public.${t}`],
  ])("denies anon %s", async (_name, sql) => {
    await actAs(db, "anon");

    await expect(db.query(sql(table))).rejects.toThrow(/permission denied/);
  });

  it("denies anon insert", async () => {
    await actAs(db, "anon");

    await expect(db.query(insertForA)).rejects.toThrow(/permission denied/);
  });

  it("denies truncate to signed-in users, which RLS would not cover", async () => {
    await actAs(db, "authenticated", A);

    await expect(db.query(`truncate public.${table}`)).rejects.toThrow(
      /permission denied/
    );
  });
});

describe("quest_stage_display view", () => {
  it("shows each user only their own stages", async () => {
    await actAs(db, "authenticated", B);

    const { rows } = await db.query<{ id: string }>(
      "select id from public.quest_stage_display"
    );
    expect(rows).toEqual([{ id: ID.stageB1 }]);
  });

  it("is closed to anon", async () => {
    await actAs(db, "anon");

    await expect(
      db.query("select * from public.quest_stage_display")
    ).rejects.toThrow(/permission denied/);
  });

  it("is read-only for signed-in users", async () => {
    await db.exec("reset role");
    const { rows } = await db.query<{ privilege: string; allowed: boolean }>(
      `select p as privilege,
              has_table_privilege('authenticated', 'public.quest_stage_display', p) as allowed
       from unnest(array['select', 'insert', 'update', 'delete', 'truncate']) as p`
    );
    expect(rows.filter((row) => row.allowed).map((row) => row.privilege)).toEqual([
      "select",
    ]);
  });
});
