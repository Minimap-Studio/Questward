// Runs the real migrations in an in-process Postgres and checks the quests
// table's row-level security as each role. Isolation for the other tables is in
// db/isolation.test.ts.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, actAs, migratedDb } from "./db/helpers";

const QUEST_A = "11111111-1111-4111-8111-111111111111";

let db: PGlite;

const storedQuests = async () => {
  await db.exec("reset role");
  return (await db.query("select id, owner_id, title from public.quests")).rows;
};

const original = [{ id: QUEST_A, owner_id: A, title: "A's quest" }];

beforeAll(async () => {
  db = await migratedDb();
  await db.query("insert into auth.users (id) values ($1), ($2)", [A, B]);
}, 30_000);

beforeEach(async () => {
  await db.exec("reset role; delete from public.quests");
  await db.query(
    "insert into public.quests (id, owner_id, title) values ($1, $2, $3)",
    [QUEST_A, A, "A's quest"]
  );
});

afterAll(() => db.close());

describe("quests row-level security", () => {
  it("lets the owner read, create, update and delete their quest", async () => {
    await actAs(db, "authenticated", A);

    expect((await db.query("select id from public.quests")).rows).toEqual([
      { id: QUEST_A },
    ]);
    const created = await db.query(
      "insert into public.quests (title) values ('New') returning owner_id"
    );
    expect(created.rows).toEqual([{ owner_id: A }]);
    const updated = await db.query(
      "update public.quests set title = 'Renamed' where id = $1",
      [QUEST_A]
    );
    expect(updated.affectedRows).toBe(1);
    const deleted = await db.query("delete from public.quests where id = $1", [
      QUEST_A,
    ]);
    expect(deleted.affectedRows).toBe(1);
  });

  it("hides A's quest from B's select, update and delete", async () => {
    await actAs(db, "authenticated", B);

    expect((await db.query("select * from public.quests")).rows).toEqual([]);
    const updated = await db.query(
      "update public.quests set title = 'taken' where id = $1",
      [QUEST_A]
    );
    expect(updated.affectedRows).toBe(0);
    const deleted = await db.query("delete from public.quests where id = $1", [
      QUEST_A,
    ]);
    expect(deleted.affectedRows).toBe(0);
    expect(await storedQuests()).toEqual(original);
  });

  it("stops B inserting a quest owned by A", async () => {
    await actAs(db, "authenticated", B);

    await expect(
      db.query("insert into public.quests (owner_id, title) values ($1, 'x')", [
        A,
      ])
    ).rejects.toThrow(/row-level security/);
    expect(await storedQuests()).toEqual(original);
  });

  it("stops ownership being reassigned", async () => {
    await actAs(db, "authenticated", A);

    await expect(
      db.query("update public.quests set owner_id = $1 where id = $2", [
        B,
        QUEST_A,
      ])
    ).rejects.toThrow(/owner_id cannot be changed/);
    expect(await storedQuests()).toEqual(original);
  });

  it.each([
    "select * from public.quests",
    `insert into public.quests (owner_id, title) values ('${A}', 'x')`,
    "update public.quests set title = 'x'",
    `update public.quests set owner_id = '${B}'`,
    "delete from public.quests",
    "truncate public.quests",
  ])("denies anon: %s", async (sql) => {
    await actAs(db, "anon");

    await expect(db.query(sql)).rejects.toThrow(/permission denied/);
    expect(await storedQuests()).toEqual(original);
  });

  it("denies truncate to signed-in users, which RLS would not cover", async () => {
    await actAs(db, "authenticated", B);

    await expect(db.query("truncate public.quests")).rejects.toThrow(
      /permission denied/
    );
  });

  it.each(["", "   ", "x".repeat(201), "x" + " ".repeat(200)])(
    "rejects the title %j",
    async (title) => {
      await actAs(db, "authenticated", A);

      await expect(
        db.query("insert into public.quests (title) values ($1)", [title])
      ).rejects.toThrow(/check constraint/);
    }
  );
});
