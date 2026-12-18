// Runs the real migrations in an in-process Postgres and checks row-level
// security as each role.
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const QUEST_A = "11111111-1111-4111-8111-111111111111";

// The parts of a Supabase project the migrations depend on, including its
// default of granting every table privilege to the API roles.
const BOOTSTRAP = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select (nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub')::uuid
  $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
`;

const db = new PGlite();
const migrations = new URL("../supabase/migrations/", import.meta.url);

async function actAs(role: "anon" | "authenticated", userId?: string) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    userId ? JSON.stringify({ sub: userId }) : "",
  ]);
  await db.exec(`set role ${role}`);
}

const storedQuests = async () => {
  await db.exec("reset role");
  return (await db.query("select id, user_id, title from public.quests")).rows;
};

const original = [{ id: QUEST_A, user_id: A, title: "A's quest" }];

beforeAll(async () => {
  await db.exec(BOOTSTRAP);
  for (const file of readdirSync(migrations).sort()) {
    await db.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  await db.query("insert into auth.users (id) values ($1), ($2)", [A, B]);
}, 30_000);

beforeEach(async () => {
  await db.exec("reset role; delete from public.quests");
  await db.query(
    "insert into public.quests (id, user_id, title) values ($1, $2, $3)",
    [QUEST_A, A, "A's quest"]
  );
});

afterAll(() => db.close());

describe("quests row-level security", () => {
  it("lets the owner read, create, update and delete their quest", async () => {
    await actAs("authenticated", A);

    expect((await db.query("select id from public.quests")).rows).toEqual([
      { id: QUEST_A },
    ]);
    const created = await db.query(
      "insert into public.quests (title) values ('New') returning user_id"
    );
    expect(created.rows).toEqual([{ user_id: A }]);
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
    await actAs("authenticated", B);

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
    await actAs("authenticated", B);

    await expect(
      db.query("insert into public.quests (user_id, title) values ($1, 'x')", [
        A,
      ])
    ).rejects.toThrow(/row-level security/);
    expect(await storedQuests()).toEqual(original);
  });

  it("stops ownership being reassigned", async () => {
    await actAs("authenticated", A);

    await expect(
      db.query("update public.quests set user_id = $1 where id = $2", [
        B,
        QUEST_A,
      ])
    ).rejects.toThrow(/row-level security/);
    expect(await storedQuests()).toEqual(original);
  });

  it.each([
    "select * from public.quests",
    `insert into public.quests (user_id, title) values ('${A}', 'x')`,
    "update public.quests set title = 'x'",
    `update public.quests set user_id = '${B}'`,
    "delete from public.quests",
    "truncate public.quests",
  ])("denies anon: %s", async (sql) => {
    await actAs("anon");

    await expect(db.query(sql)).rejects.toThrow(/permission denied/);
    expect(await storedQuests()).toEqual(original);
  });

  it("denies truncate to signed-in users, which RLS would not cover", async () => {
    await actAs("authenticated", B);

    await expect(db.query("truncate public.quests")).rejects.toThrow(
      /permission denied/
    );
  });

  it.each(["", "   ", "x".repeat(201), "x" + " ".repeat(200)])(
    "rejects the title %j",
    async (title) => {
      await actAs("authenticated", A);

      await expect(
        db.query("insert into public.quests (title) values ($1)", [title])
      ).rejects.toThrow(/check constraint/);
    }
  );
});
