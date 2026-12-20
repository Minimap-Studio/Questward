// Shared setup for the database tests. They run the real migrations in an
// in-process Postgres (PGlite): no Docker, network or hosted project.
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// The parts of a Supabase project the migrations depend on, including its
// default of granting every table privilege to the API roles.
export const BOOTSTRAP = `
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

const migrationsDir = new URL("../../../supabase/migrations/", import.meta.url);
const rollbackDir = new URL("../../../supabase/rollback/", import.meta.url);

export const migrationNames = () => readdirSync(migrationsDir).sort();
export const rollbackNames = () => readdirSync(rollbackDir).sort();

export async function migrateUp(db: PGlite, name: string) {
  await db.exec(readFileSync(new URL(name, migrationsDir), "utf8"));
}

export async function migrateDown(db: PGlite, name: string) {
  await db.exec(readFileSync(new URL(name, rollbackDir), "utf8"));
}

export async function emptyDb() {
  const db = new PGlite();
  await db.exec(BOOTSTRAP);
  return db;
}

export async function migratedDb() {
  const db = await emptyDb();
  for (const name of migrationNames()) await migrateUp(db, name);
  return db;
}

export async function actAs(
  db: PGlite,
  role: "anon" | "authenticated",
  userId?: string
) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    userId ? JSON.stringify({ sub: userId }) : "",
  ]);
  await db.exec(`set role ${role}`);
}

/** The SQLSTATE of the error a statement raises, or null if it succeeds. */
export async function sqlState(run: Promise<unknown>) {
  try {
    await run;
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "unknown";
  }
}

export const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const A = uuid(0xa);
export const B = uuid(0xb);

// Fixed ids. Two users; A has two quests, B has one.
export const ID = {
  questA1: uuid(101),
  questA2: uuid(102),
  questB1: uuid(103),
  stageA1: uuid(201), // questA1, position 0
  stageA2: uuid(202), // questA1, position 1
  stageA3: uuid(203), // questA2
  stageB1: uuid(204), // questB1
  criterionA1: uuid(301),
  criterionB1: uuid(302),
  skillA1: uuid(401),
  skillB1: uuid(402),
  stageSkillA1: uuid(501),
  stageSkillB1: uuid(502),
  subquestA1: uuid(601), // questA1, stageA1
  subquestA2: uuid(602), // questA1, stageA1
  subquestA3: uuid(603), // questA2, stageA3
  subquestB1: uuid(604), // questB1, stageB1
  subquestB2: uuid(605), // questB1, stageB1
  dependencyA1: uuid(701), // subquestA2 depends on subquestA1
  dependencyB1: uuid(702),
  milestoneA1: uuid(801),
  milestoneB1: uuid(802),
  evidenceA1: uuid(901), // skillA1 only
  evidenceB1: uuid(902), // skillB1 only
};

/** Replaces all data with two users who each own a small, valid tree. */
export async function seed(db: PGlite) {
  await db.exec("reset role");
  await db.exec("truncate auth.users cascade");
  await db.exec(`
    insert into auth.users (id) values ('${A}'), ('${B}');
    insert into public.quests (id, owner_id, title) values
      ('${ID.questA1}', '${A}', 'A quest one'),
      ('${ID.questA2}', '${A}', 'A quest two'),
      ('${ID.questB1}', '${B}', 'B quest one');
    insert into public.quest_stages (id, owner_id, quest_id, title, position) values
      ('${ID.stageA1}', '${A}', '${ID.questA1}', 'A stage 1', 0),
      ('${ID.stageA2}', '${A}', '${ID.questA1}', 'A stage 2', 1),
      ('${ID.stageA3}', '${A}', '${ID.questA2}', 'A stage 3', 0),
      ('${ID.stageB1}', '${B}', '${ID.questB1}', 'B stage 1', 0);
    insert into public.stage_criteria (id, owner_id, stage_id, description, position) values
      ('${ID.criterionA1}', '${A}', '${ID.stageA1}', 'A criterion', 0),
      ('${ID.criterionB1}', '${B}', '${ID.stageB1}', 'B criterion', 0);
    insert into public.skills (id, owner_id, name) values
      ('${ID.skillA1}', '${A}', 'Writing'),
      ('${ID.skillB1}', '${B}', 'Writing');
    insert into public.stage_skills (id, owner_id, stage_id, skill_id) values
      ('${ID.stageSkillA1}', '${A}', '${ID.stageA1}', '${ID.skillA1}'),
      ('${ID.stageSkillB1}', '${B}', '${ID.stageB1}', '${ID.skillB1}');
    insert into public.subquests (id, owner_id, quest_id, stage_id, title, outcome) values
      ('${ID.subquestA1}', '${A}', '${ID.questA1}', '${ID.stageA1}', 'A sub 1', 'Outcome'),
      ('${ID.subquestA2}', '${A}', '${ID.questA1}', '${ID.stageA1}', 'A sub 2', 'Outcome'),
      ('${ID.subquestA3}', '${A}', '${ID.questA2}', '${ID.stageA3}', 'A sub 3', 'Outcome'),
      ('${ID.subquestB1}', '${B}', '${ID.questB1}', '${ID.stageB1}', 'B sub 1', 'Outcome'),
      ('${ID.subquestB2}', '${B}', '${ID.questB1}', '${ID.stageB1}', 'B sub 2', 'Outcome');
    insert into public.subquest_dependencies (id, owner_id, subquest_id, depends_on_id) values
      ('${ID.dependencyA1}', '${A}', '${ID.subquestA2}', '${ID.subquestA1}'),
      ('${ID.dependencyB1}', '${B}', '${ID.subquestB2}', '${ID.subquestB1}');
    insert into public.milestones (id, owner_id, subquest_id, title, outcome, position) values
      ('${ID.milestoneA1}', '${A}', '${ID.subquestA1}', 'A milestone', 'Outcome', 0),
      ('${ID.milestoneB1}', '${B}', '${ID.subquestB1}', 'B milestone', 'Outcome', 0);
    insert into public.evidence_links (id, owner_id, label, url, skill_id) values
      ('${ID.evidenceA1}', '${A}', 'A evidence', 'https://example.com/a', '${ID.skillA1}'),
      ('${ID.evidenceB1}', '${B}', 'B evidence', 'https://example.com/b', '${ID.skillB1}');
  `);
}
