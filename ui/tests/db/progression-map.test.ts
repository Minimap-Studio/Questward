// The progression map's data (B008), run for real in PGlite: evidence links and
// remaining questions are private to their owner, cannot point at another user's
// stage or skill, and survive a rename or reorder through save_quest.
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

const asSuper = async <T extends object>(text: string, params: unknown[] = []) => {
  await db.exec("reset role");
  return (await db.query<T>(text, params)).rows;
};

const evidenceOnStage = uuid(950);

describe("evidence_links", () => {
  it("is invisible to another user, directly and through nested reads", async () => {
    await asSuper(
      "insert into public.evidence_links (id, owner_id, label, stage_id) values ($1, $2, 'Stage proof', $3)",
      [evidenceOnStage, A, ID.stageA1]
    );
    await actAs(db, "authenticated", B);

    expect((await db.query("select id from public.evidence_links where owner_id = $1", [A])).rows).toEqual([]);
    expect((await db.query("select id from public.evidence_links")).rows).toEqual([
      { id: ID.evidenceB1 },
    ]);
    // Nested: evidence reached by way of A's stage, skill and quest.
    expect(
      (
        await db.query(
          `select e.id from public.quest_stages s
           join public.evidence_links e on e.stage_id = s.id
           where s.id = $1`,
          [ID.stageA1]
        )
      ).rows
    ).toEqual([]);
    expect(
      (
        await db.query(
          `select e.id from public.skills k
           join public.evidence_links e on e.skill_id = k.id
           where k.id = $1`,
          [ID.skillA1]
        )
      ).rows
    ).toEqual([]);
    expect(
      (await db.query("select id from public.quest_stage_display where quest_id = $1", [ID.questA1])).rows
    ).toEqual([]);
    expect((await db.query("select id from public.quest_stages where id = $1", [ID.stageA1])).rows).toEqual([]);
    expect((await db.query("select id from public.stage_criteria where id = $1", [ID.criterionA1])).rows).toEqual([]);
  });

  it("cannot be attached to another user's stage or skill", async () => {
    await actAs(db, "authenticated", B);

    expect(
      await sqlState(
        db.query("insert into public.evidence_links (label, stage_id) values ('x', $1)", [ID.stageA1])
      )
    ).toBe("23503");
    expect(
      await sqlState(
        db.query("insert into public.evidence_links (label, skill_id) values ('x', $1)", [ID.skillA1])
      )
    ).toBe("23503");
    // Naming A as the owner is refused by row-level security.
    expect(
      await sqlState(
        db.query("insert into public.evidence_links (owner_id, label, stage_id) values ($1, 'x', $2)", [
          A,
          ID.stageA1,
        ])
      )
    ).toBe("42501");
  });

  it("needs a stage or a skill, and a label", async () => {
    await actAs(db, "authenticated", A);

    expect(await sqlState(db.query("insert into public.evidence_links (label) values ('x')"))).toBe("23514");
    expect(
      await sqlState(db.query("insert into public.evidence_links (label, stage_id) values ('  ', $1)", [ID.stageA1]))
    ).toBe("23514");
    expect(
      await sqlState(
        db.query("insert into public.evidence_links (label, url, stage_id) values ('x', $1, $2)", [
          "h".repeat(2001),
          ID.stageA1,
        ])
      )
    ).toBe("23514");
    expect(
      await sqlState(
        db.query("insert into public.evidence_links (label, stage_id) values ('x', $1)", [ID.stageA1])
      )
    ).toBeNull();
  });

  it("goes with its stage or skill", async () => {
    await asSuper(
      "insert into public.evidence_links (id, owner_id, label, stage_id) values ($1, $2, 'Stage proof', $3)",
      [evidenceOnStage, A, ID.stageA2]
    );
    await asSuper("delete from public.skills where id = $1", [ID.skillA1]);
    expect(await asSuper("select 1 from public.evidence_links where id = $1", [ID.evidenceA1])).toHaveLength(0);

    await asSuper("delete from public.quests where id = $1", [ID.questA1]);
    expect(await asSuper("select 1 from public.evidence_links where id = $1", [evidenceOnStage])).toHaveLength(0);
  });

  it("makes a stage referenced, so it can be archived but not deleted", async () => {
    await asSuper(
      "insert into public.evidence_links (id, owner_id, label, stage_id) values ($1, $2, 'Stage proof', $3)",
      [evidenceOnStage, A, ID.stageA2]
    );
    expect(
      (await asSuper<{ r: boolean }>("select public.stage_is_referenced($1) as r", [ID.stageA2]))[0].r
    ).toBe(true);

    await actAs(db, "authenticated", A);
    expect(await sqlState(db.query("delete from public.quest_stages where id = $1", [ID.stageA2]))).toBe("23503");
  });
});

describe("remaining_questions", () => {
  it("is optional and holds a short list of text", async () => {
    await actAs(db, "authenticated", A);

    await db.query("update public.quest_stages set remaining_questions = $1 where id = $2", [
      ["Who is the audience?", "How often?"],
      ID.stageA1,
    ]);
    const { rows } = await db.query<{ remaining_questions: string[] | null }>(
      "select remaining_questions from public.quest_stages where id in ($1, $2) order by position",
      [ID.stageA1, ID.stageA2]
    );
    expect(rows.map((r) => r.remaining_questions)).toEqual([["Who is the audience?", "How often?"], null]);

    expect(
      await sqlState(
        db.query("update public.quest_stages set remaining_questions = $1 where id = $2", [
          Array.from({ length: 21 }, (_, i) => `q${i}`),
          ID.stageA1,
        ])
      )
    ).toBe("23514");
  });
});

describe("renaming and reordering through save_quest", () => {
  it("keeps stage ids and their evidence links, and leaves remaining questions alone", async () => {
    await asSuper(
      "insert into public.evidence_links (id, owner_id, label, stage_id) values ($1, $2, 'Stage proof', $3)",
      [evidenceOnStage, A, ID.stageA1]
    );
    await asSuper("update public.quest_stages set remaining_questions = array['Open?'] where id = $1", [ID.stageA1]);
    const [{ revision }] = await asSuper<{ revision: number }>("select revision from public.quests where id = $1", [
      ID.questA1,
    ]);

    await actAs(db, "authenticated", A);
    await db.query("select public.save_quest($1, $2::jsonb)", [
      ID.questA1,
      JSON.stringify({
        revision,
        title: "A quest one",
        purpose: "",
        stages: [
          { id: ID.stageA2, name: "Renamed second, now first" },
          { id: ID.stageA1, name: "Renamed first, now second" },
        ],
      }),
    ]);

    const stages = await asSuper<{ id: string; title: string; position: number; remaining_questions: string[] | null }>(
      "select id, title, position, remaining_questions from public.quest_stages where quest_id = $1 order by position",
      [ID.questA1]
    );
    expect(stages.map((s) => s.id)).toEqual([ID.stageA2, ID.stageA1]);
    expect(stages.map((s) => s.title)).toEqual(["Renamed second, now first", "Renamed first, now second"]);
    expect(stages[1].remaining_questions).toEqual(["Open?"]);

    const links = await asSuper<{ id: string; stage_id: string }>(
      "select id, stage_id from public.evidence_links where id = $1",
      [evidenceOnStage]
    );
    expect(links).toEqual([{ id: evidenceOnStage, stage_id: ID.stageA1 }]);
  });
});
