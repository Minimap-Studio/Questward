// The migrations apply to an empty database, each rollback undoes exactly its
// migration, and up, down, up lands on the same schema.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, describe, expect, it } from "vitest";
import {
  emptyDb,
  migratedDb,
  migrateDown,
  migrateUp,
  migrationNames,
  rollbackNames,
} from "./helpers";

// Everything a migration can change that matters, as comparable text.
async function snapshot(db: PGlite) {
  await db.exec("reset role");
  const lines: string[] = [];
  const add = async (label: string, sql: string) => {
    const { rows } = await db.query<{ line: string }>(sql);
    for (const row of rows) lines.push(`${label}: ${row.line}`);
  };
  const pub = "'public'::regnamespace";

  await add(
    "relation",
    `select relname || ' ' || relkind::text || ' rls=' || relrowsecurity::text
       || ' opts=' || coalesce(reloptions::text, '') as line
     from pg_class where relnamespace = ${pub} and relkind in ('r', 'v', 'S') order by 1`
  );
  await add(
    "column",
    `select c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
       || ' notnull=' || a.attnotnull::text
       || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') as line
     from pg_attribute a
     join pg_class c on c.oid = a.attrelid
     left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where c.relnamespace = ${pub} and c.relkind in ('r', 'v')
       and a.attnum > 0 and not a.attisdropped order by 1`
  );
  await add(
    "constraint",
    `select conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) as line
     from pg_constraint where connamespace = ${pub} order by 1`
  );
  await add("index", `select indexdef as line from pg_indexes where schemaname = 'public' order by 1`);
  await add(
    "policy",
    `select tablename || ' ' || policyname || ' ' || cmd || ' ' || roles::text
       || ' using=' || coalesce(qual, '') || ' check=' || coalesce(with_check, '') as line
     from pg_policies where schemaname = 'public' order by 1`
  );
  await add(
    "trigger",
    `select pg_get_triggerdef(t.oid) as line from pg_trigger t
     join pg_class c on c.oid = t.tgrelid
     where c.relnamespace = ${pub} and not t.tgisinternal order by 1`
  );
  await add(
    "function",
    `select proname || ' secdef=' || prosecdef::text || ' config=' || coalesce(proconfig::text, '') as line
     from pg_proc where pronamespace = ${pub} order by 1`
  );
  await add(
    "view",
    `select viewname || ' ' || definition as line from pg_views where schemaname = 'public' order by 1`
  );
  await add(
    "grant",
    `select table_name || ' ' || grantee || ' ' || privilege_type as line
     from information_schema.role_table_grants
     where table_schema = 'public' and grantee in ('anon', 'authenticated') order by 1`
  );
  return lines;
}

const dbs: PGlite[] = [];
const track = <T extends PGlite>(db: T) => (dbs.push(db), db);
afterAll(() => Promise.all(dbs.map((db) => db.close())));

describe("migrations", () => {
  it("pair every migration with a rollback script", () => {
    expect(rollbackNames()).toEqual(migrationNames());
  });

  it("apply cleanly, in order, to an empty database", async () => {
    const db = track(await emptyDb());
    for (const name of migrationNames()) await migrateUp(db, name);

    await db.exec("reset role");
    const { rows } = await db.query<{ relname: string }>(
      `select relname from pg_class
       where relnamespace = 'public'::regnamespace and relkind in ('r', 'v')
       order by relname`
    );
    expect(rows.map((row) => row.relname)).toEqual([
      "commitment_state",
      "cycle_commitments",
      "cycle_revisions",
      "cycles",
      "decision_events",
      "evidence_links",
      "journal_entries",
      "milestones",
      "quest_stage_display",
      "quest_stages",
      "quests",
      "skills",
      "stage_criteria",
      "stage_skills",
      "subquest_decisions",
      "subquest_dependencies",
      "subquest_resume_points",
      "subquests",
    ]);
  }, 30_000);

  it("index every foreign key and every owner_id", async () => {
    const db = track(await migratedDb());

    // A foreign key is indexed when some index starts with its first column.
    const { rows: unindexed } = await db.query<{ line: string }>(
      `select c.conrelid::regclass || ' ' || c.conname as line
       from pg_constraint c
       where c.contype = 'f' and c.connamespace = 'public'::regnamespace
         and not exists (
           select 1 from pg_index i
           where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]
         )`
    );
    expect(unindexed).toEqual([]);

    const { rows: noOwnerIndex } = await db.query<{ relname: string }>(
      `select c.relname from pg_class c
       join pg_attribute a on a.attrelid = c.oid and a.attname = 'owner_id'
       where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
         and not exists (
           select 1 from pg_index i where i.indrelid = c.oid and i.indkey[0] = a.attnum
         )`
    );
    expect(noOwnerIndex).toEqual([]);
  }, 30_000);

  // B004 removed clients' direct writes to subquests and milestones, so these
  // functions run as their owner and filter on auth.uid() themselves. Any other
  // function must run as the caller.
  // B005 adds the commitment functions, their helpers and the trigger functions.
  const SECURITY_DEFINER = [
    "activate_subquest",
    "add_milestone",
    "bump_commitments",
    "check_secondary_has_primary",
    "commitment_item",
    "commitments_json",
    "complete_milestone",
    "complete_subquest",
    "create_subquest",
    "get_commitments",
    "lock_commitments",
    "log_decision",
    "promote_secondary",
    "release_roles_after_delete",
    "release_roles_on_quest_archive",
    "release_subquest",
    "replace_subquest",
    // B006: the one write path for cycles.
    "start_cycle",
    // B012: the resume point is written only by the trigger and these functions.
    "clear_resume_note",
    "journal_resume_sync",
    "lock_resume_point",
    "replace_resume_note",
  ].sort();

  it("keep functions security invoker, bar the audited few, with an empty search path", async () => {
    const db = track(await migratedDb());
    const { rows } = await db.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[];
      anon_can_run: boolean;
    }>(
      `select proname, prosecdef, proconfig,
              has_function_privilege('anon', oid, 'execute') as anon_can_run
       from pg_proc where pronamespace = 'public'::regnamespace`
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.proconfig, row.proname).toContain('search_path=""');
    }
    // The definers are exactly the audited ones, and signed-out users cannot run them.
    const definers = rows.filter((row) => row.prosecdef);
    expect(definers.map((row) => row.proname).sort()).toEqual(SECURITY_DEFINER);
    for (const row of definers) expect(row.anon_can_run, row.proname).toBe(false);
  }, 30_000);

  it("roll back one at a time, then apply again, to the same schema", async () => {
    const db = track(await emptyDb());
    const names = migrationNames();

    // snapshots[k] is the schema after the first k migrations.
    const snapshots = [await snapshot(db)];
    for (const name of names) {
      await migrateUp(db, name);
      snapshots.push(await snapshot(db));
    }

    for (let k = names.length; k >= 1; k--) {
      await migrateDown(db, names[k - 1]);
      expect(await snapshot(db), `after rolling back ${names[k - 1]}`).toEqual(
        snapshots[k - 1]
      );
    }

    for (const name of names) await migrateUp(db, name);
    expect(await snapshot(db)).toEqual(snapshots[names.length]);
  }, 60_000);
});
