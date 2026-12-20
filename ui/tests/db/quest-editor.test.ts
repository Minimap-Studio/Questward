// save_quest and the stage delete guard (B003), run for real in PGlite as signed-in
// users. Nothing here mocks the database: ownership, revisions, atomicity and the
// refusal to delete a referenced stage are what the editor's API relies on.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, ID, actAs, migratedDb, seed } from "./helpers";

let db: PGlite;

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

beforeEach(async () => {
  await seed(db);
});

afterAll(() => db.close());

type Criterion = { id?: string; text: string };
type Stage = {
  id?: string;
  name: string;
  purpose?: string;
  capabilities?: string;
  suggestedPilot?: string;
  criteria?: Criterion[];
  skillIds?: string[];
};
type Payload = {
  revision?: number;
  title: string;
  purpose?: string;
  audience?: string;
  deadline?: string | null;
  stages: Stage[];
  archiveStageIds?: string[];
  deleteStageIds?: string[];
};

/** Runs save_quest as a signed-in user. Resolves to the quest id or the error. */
async function save(
  user: string,
  questId: string | null,
  payload: Payload
): Promise<{ id: string | null; error: { code?: string; message: string } | null }> {
  await actAs(db, "authenticated", user);
  try {
    const { rows } = await db.query<{ id: string }>(
      "select public.save_quest($1, $2::jsonb) as id",
      [questId, JSON.stringify(payload)]
    );
    return { id: rows[0].id, error: null };
  } catch (e) {
    const { code, message } = e as { code?: string; message: string };
    return { id: null, error: { code, message } };
  }
}

/** Reads as the superuser, so assertions see every row. */
async function sql<T extends object>(text: string, params: unknown[] = []) {
  await db.exec("reset role");
  return (await db.query<T>(text, params)).rows;
}

const stagesOf = (questId: string) =>
  sql<{
    id: string;
    title: string;
    position: number;
    archived_at: string | null;
    revision: number;
  }>(
    `select id, title, position, archived_at::text, revision
     from public.quest_stages where quest_id = $1 order by position`,
    [questId]
  );

const questRow = async (id: string) =>
  (
    await sql<{
      title: string;
      purpose: string | null;
      audience: string | null;
      deadline: string | null;
      revision: number;
      current_stage_id: string | null;
    }>(
      `select title, purpose, audience, deadline::text, revision, current_stage_id
       from public.quests where id = $1`,
      [id]
    )
  )[0];

/** A valid payload for a quest's stages as they are now, to change in a test. */
async function currentPayload(questId: string): Promise<Required<Payload>> {
  const quest = await questRow(questId);
  const stages = await sql<{
    id: string;
    title: string;
    purpose: string | null;
    capabilities: string | null;
    pilot_suggestion: string | null;
  }>(
    `select id, title, purpose, capabilities, pilot_suggestion
     from public.quest_stages where quest_id = $1 and archived_at is null order by position`,
    [questId]
  );
  const out: Stage[] = [];
  for (const s of stages) {
    const criteria = await sql<{ id: string; description: string }>(
      "select id, description from public.stage_criteria where stage_id = $1 order by position",
      [s.id]
    );
    const skills = await sql<{ skill_id: string }>(
      "select skill_id from public.stage_skills where stage_id = $1",
      [s.id]
    );
    out.push({
      id: s.id,
      name: s.title,
      purpose: s.purpose ?? "",
      capabilities: s.capabilities ?? "",
      suggestedPilot: s.pilot_suggestion ?? "",
      criteria: criteria.map((c) => ({ id: c.id, text: c.description })),
      skillIds: skills.map((k) => k.skill_id),
    });
  }
  return {
    revision: quest.revision,
    title: quest.title,
    purpose: quest.purpose ?? "",
    audience: quest.audience ?? "",
    deadline: quest.deadline,
    stages: out,
    archiveStageIds: [],
    deleteStageIds: [],
  };
}

const BILL_NYE: Payload = {
  title: "Operation Bill Nye",
  purpose: "Explain technology the way Bill Nye explained science.",
  stages: [{ name: "Text" }, { name: "Newsletter" }, { name: "Video" }, { name: "Audio" }],
};

describe("creating a quest", () => {
  it("keeps the order of Operation Bill Nye's stages after a reload", async () => {
    const created = await save(A, null, BILL_NYE);
    expect(created.error).toBeNull();

    const stages = await stagesOf(created.id!);
    expect(stages.map((s) => s.title)).toEqual(["Text", "Newsletter", "Video", "Audio"]);
    expect(stages.map((s) => s.position)).toEqual([0, 1, 2, 3]);

    const quest = await questRow(created.id!);
    expect(quest).toMatchObject({
      title: "Operation Bill Nye",
      audience: null,
      deadline: null,
      revision: 1,
      current_stage_id: null,
    });
  });

  it("takes the owner from the session and activates nothing", async () => {
    const { id } = await save(A, null, BILL_NYE);

    const [row] = await sql<{ owner_id: string; owners: number }>(
      `select q.owner_id, (select count(distinct owner_id)::int from public.quest_stages where quest_id = q.id) as owners
       from public.quests q where q.id = $1`,
      [id]
    );
    expect(row.owner_id).toBe(A);
    expect(row.owners).toBe(1);

    const flags = await sql<{ assessed_available: boolean; completed_at: string | null }>(
      "select assessed_available, completed_at::text from public.quest_stages where quest_id = $1",
      [id]
    );
    expect(flags.every((f) => !f.assessed_available && f.completed_at === null)).toBe(true);
    expect(
      (await sql<{ n: number }>("select count(*)::int as n from public.subquests where quest_id = $1", [id]))[0].n
    ).toBe(0);
  });

  it("stores stage details, criteria and own skill links", async () => {
    const { id, error } = await save(A, null, {
      title: "Quest",
      purpose: "Purpose",
      audience: "Everyone",
      deadline: "2031-02-03",
      stages: [
        {
          name: "Text",
          purpose: "Write",
          capabilities: "Clear prose",
          suggestedPilot: "A newsletter",
          criteria: [{ text: "Ships weekly" }, { text: "Has readers" }],
          skillIds: [ID.skillA1],
        },
      ],
    });
    expect(error).toBeNull();

    expect((await questRow(id!)).deadline).toBe("2031-02-03");
    const [stage] = await sql<{ id: string; capabilities: string; pilot_suggestion: string }>(
      "select id, capabilities, pilot_suggestion from public.quest_stages where quest_id = $1",
      [id]
    );
    expect(stage).toMatchObject({ capabilities: "Clear prose", pilot_suggestion: "A newsletter" });
    const criteria = await sql<{ description: string; position: number }>(
      "select description, position from public.stage_criteria where stage_id = $1 order by position",
      [stage.id]
    );
    expect(criteria.map((c) => c.description)).toEqual(["Ships weekly", "Has readers"]);
    expect(
      (await sql<{ skill_id: string }>("select skill_id from public.stage_skills where stage_id = $1", [stage.id]))
        .map((r) => r.skill_id)
    ).toEqual([ID.skillA1]);
  });

  it("rejects a payload that tries to name existing rows or delete things", async () => {
    for (const extra of [
      { stages: [{ id: ID.stageA1, name: "Taken" }] },
      { archiveStageIds: [ID.stageA1] },
      { deleteStageIds: [ID.stageA2] },
    ]) {
      const result = await save(A, null, { ...BILL_NYE, ...extra });
      expect(result.error?.message).toBe("invalid_payload");
    }
    expect(await sql("select 1 from public.quests where title = 'Operation Bill Nye'")).toHaveLength(0);
  });

  it("needs between one and twenty stages", async () => {
    expect((await save(A, null, { ...BILL_NYE, stages: [] })).error?.message).toBe("invalid_payload");
    const many = Array.from({ length: 21 }, (_, i) => ({ name: `Stage ${i}` }));
    expect((await save(A, null, { ...BILL_NYE, stages: many })).error?.message).toBe("invalid_payload");
    const twenty = Array.from({ length: 20 }, (_, i) => ({ name: `Stage ${i}` }));
    expect((await save(A, null, { ...BILL_NYE, stages: twenty })).error).toBeNull();
  });

  it("leaves nothing behind when part of it is refused", async () => {
    const result = await save(A, null, {
      ...BILL_NYE,
      stages: [{ name: "Text" }, { name: "Newsletter", skillIds: [ID.skillB1] }],
    });
    expect(result.error?.message).toBe("skill_not_found");
    expect(await sql("select 1 from public.quests where title = 'Operation Bill Nye'")).toHaveLength(0);
    expect(await sql("select 1 from public.quest_stages where title = 'Text'")).toHaveLength(0);
  });

  it("refuses values the table constraints refuse, with their SQLSTATEs", async () => {
    const blank = await save(A, null, { ...BILL_NYE, stages: [{ name: "   " }] });
    expect(blank.error?.code).toBe("23514");
    const badDate = await save(A, null, { ...BILL_NYE, deadline: "2031-13-45" });
    expect(badDate.error?.code).toMatch(/^22/);
  });
});

describe("editing the path", () => {
  it("renames and reorders stages without changing their ids or what points at them", async () => {
    const before = await currentPayload(ID.questA1);
    const [first, second] = before.stages;
    expect([first.id, second.id]).toEqual([ID.stageA1, ID.stageA2]);

    const result = await save(A, ID.questA1, {
      ...before,
      stages: [{ ...second, name: "Renamed second" }, { ...first, name: "Renamed first" }],
    });
    expect(result.error).toBeNull();

    const stages = await stagesOf(ID.questA1);
    expect(stages.map((s) => [s.id, s.title, s.position])).toEqual([
      [ID.stageA2, "Renamed second", 0],
      [ID.stageA1, "Renamed first", 1],
    ]);
    // The subquests that were pointing at stage A1 still do.
    const subs = await sql<{ id: string; stage_id: string }>(
      "select id, stage_id from public.subquests where quest_id = $1 order by id",
      [ID.questA1]
    );
    expect(subs.map((s) => s.stage_id)).toEqual([ID.stageA1, ID.stageA1]);
    // And so does its criterion, with the same id.
    expect(
      (await sql<{ id: string }>("select id from public.stage_criteria where stage_id = $1", [ID.stageA1]))
        .map((r) => r.id)
    ).toEqual([ID.criterionA1]);
  });

  it("adds a stage in the middle and renumbers", async () => {
    const before = await currentPayload(ID.questA1);
    const [first, second] = before.stages;
    await save(A, ID.questA1, { ...before, stages: [first, { name: "Inserted" }, second] });

    const stages = await stagesOf(ID.questA1);
    expect(stages.map((s) => [s.title, s.position])).toEqual([
      ["A stage 1", 0],
      ["Inserted", 1],
      ["A stage 2", 2],
    ]);
    expect(stages[0].id).toBe(ID.stageA1);
    expect(stages[2].id).toBe(ID.stageA2);
  });

  it("adds, edits and removes criteria, keeping the ids of the ones that stay", async () => {
    const before = await currentPayload(ID.questA1);
    const [first, second] = before.stages;
    await save(A, ID.questA1, {
      ...before,
      stages: [
        { ...first, criteria: [{ id: ID.criterionA1, text: "Edited" }, { text: "Brand new" }] },
        second,
      ],
    });
    let criteria = await sql<{ id: string; description: string; position: number }>(
      "select id, description, position from public.stage_criteria where stage_id = $1 order by position",
      [ID.stageA1]
    );
    expect(criteria.map((c) => c.description)).toEqual(["Edited", "Brand new"]);
    expect(criteria[0].id).toBe(ID.criterionA1);

    const mid = await currentPayload(ID.questA1);
    await save(A, ID.questA1, {
      ...mid,
      stages: [{ ...mid.stages[0], criteria: [mid.stages[0].criteria![1]] }, mid.stages[1]],
    });
    criteria = await sql("select id, description, position from public.stage_criteria where stage_id = $1", [
      ID.stageA1,
    ]);
    expect(criteria.map((c) => c.description)).toEqual(["Brand new"]);
  });

  it("does not bump the revision of rows that did not change", async () => {
    const before = await currentPayload(ID.questA1);
    await save(A, ID.questA1, before);

    expect((await stagesOf(ID.questA1)).every((s) => s.revision === 1)).toBe(true);
    expect((await questRow(ID.questA1)).revision).toBe(2);
  });

  it("does not activate, assess or complete anything, nor move the current stage", async () => {
    await db.exec("reset role");
    await db.query("update public.quest_stages set assessed_available = true, completed_at = now() where id = $1", [
      ID.stageA2,
    ]);
    await db.query("update public.quests set current_stage_id = $1 where id = $2", [ID.stageA1, ID.questA1]);

    const before = await currentPayload(ID.questA1);
    await save(A, ID.questA1, { ...before, title: "Retitled" });

    expect((await questRow(ID.questA1)).current_stage_id).toBe(ID.stageA1);
    const [a2] = await sql<{ assessed_available: boolean; completed: boolean }>(
      "select assessed_available, completed_at is not null as completed from public.quest_stages where id = $1",
      [ID.stageA2]
    );
    expect(a2).toEqual({ assessed_available: true, completed: true });
  });

  it("links and unlinks the user's own skills per stage", async () => {
    const own = (
      await sql<{ id: string }>(
        "insert into public.skills (owner_id, name) values ($1, 'Editing') returning id",
        [A]
      )
    )[0].id;
    const before = await currentPayload(ID.questA1);
    const [first, second] = before.stages;
    expect(first.skillIds).toEqual([ID.skillA1]);

    await save(A, ID.questA1, {
      ...before,
      stages: [{ ...first, skillIds: [own] }, { ...second, skillIds: [own, ID.skillA1] }],
    });
    const links = await sql<{ stage_id: string; skill_id: string }>(
      "select stage_id, skill_id from public.stage_skills where stage_id in ($1, $2) order by stage_id, skill_id",
      [ID.stageA1, ID.stageA2]
    );
    expect(links).toHaveLength(3);
    expect(links.filter((l) => l.stage_id === ID.stageA1).map((l) => l.skill_id)).toEqual([own]);
  });
});

describe("removing a stage", () => {
  it("archives a referenced stage and keeps it, with everything that points at it", async () => {
    const before = await currentPayload(ID.questA1);
    const [referenced, other] = before.stages;

    const result = await save(A, ID.questA1, {
      ...before,
      stages: [other],
      archiveStageIds: [referenced.id!],
    });
    expect(result.error).toBeNull();

    const stages = await stagesOf(ID.questA1);
    expect(stages.map((s) => [s.id, s.archived_at !== null, s.position])).toEqual([
      [ID.stageA2, false, 0],
      [ID.stageA1, true, 1],
    ]);
    expect(
      (await sql<{ stage_id: string }>("select stage_id from public.subquests where quest_id = $1", [ID.questA1]))
        .map((s) => s.stage_id)
    ).toEqual([ID.stageA1, ID.stageA1]);
    expect(await sql("select 1 from public.stage_criteria where stage_id = $1", [ID.stageA1])).toHaveLength(1);
    expect(await sql("select 1 from public.stage_skills where stage_id = $1", [ID.stageA1])).toHaveLength(1);
  });

  it("keeps archived stages after the ones on the path when stages are added later", async () => {
    const before = await currentPayload(ID.questA1);
    await save(A, ID.questA1, { ...before, stages: [before.stages[1]], archiveStageIds: [ID.stageA1] });

    const next = await currentPayload(ID.questA1);
    await save(A, ID.questA1, { ...next, stages: [{ name: "New first" }, ...next.stages] });

    expect((await stagesOf(ID.questA1)).map((s) => [s.title, s.position])).toEqual([
      ["New first", 0],
      ["A stage 2", 1],
      ["A stage 1", 2],
    ]);
  });

  it("deletes a stage nothing points at, with its criteria and skill links", async () => {
    await db.query("insert into public.stage_criteria (owner_id, stage_id, description, position) values ($1, $2, 'c', 0)", [
      A,
      ID.stageA2,
    ]);
    await db.query("insert into public.stage_skills (owner_id, stage_id, skill_id) values ($1, $2, $3)", [
      A,
      ID.stageA2,
      ID.skillA1,
    ]);
    const before = await currentPayload(ID.questA1);

    const result = await save(A, ID.questA1, {
      ...before,
      stages: [before.stages[0]],
      deleteStageIds: [ID.stageA2],
    });
    expect(result.error).toBeNull();
    expect((await stagesOf(ID.questA1)).map((s) => s.id)).toEqual([ID.stageA1]);
    expect(await sql("select 1 from public.stage_criteria where stage_id = $1", [ID.stageA2])).toHaveLength(0);
    expect(await sql("select 1 from public.stage_skills where stage_id = $1", [ID.stageA2])).toHaveLength(0);
  });

  it("refuses to delete a referenced stage and changes nothing else in that save", async () => {
    const before = await currentPayload(ID.questA1);
    const result = await save(A, ID.questA1, {
      ...before,
      title: "Should not stick",
      stages: [before.stages[1]],
      deleteStageIds: [ID.stageA1],
    });

    expect(result.error).toEqual({ code: "23503", message: "stage_referenced" });
    expect((await questRow(ID.questA1)).title).toBe("A quest one");
    expect((await questRow(ID.questA1)).revision).toBe(1);
    expect((await stagesOf(ID.questA1)).map((s) => s.id)).toEqual([ID.stageA1, ID.stageA2]);
    expect(await sql("select 1 from public.stage_criteria where stage_id = $1", [ID.stageA1])).toHaveLength(1);
  });

  it("refuses a direct DELETE of a referenced stage, for the owner and for the superuser", async () => {
    await actAs(db, "authenticated", A);
    await expect(db.query("delete from public.quest_stages where id = $1", [ID.stageA1])).rejects.toMatchObject({
      code: "23503",
    });
    await db.exec("reset role");
    await expect(db.query("delete from public.quest_stages where id = $1", [ID.stageA1])).rejects.toMatchObject({
      code: "23503",
    });
    expect(await sql("select 1 from public.quest_stages where id = $1", [ID.stageA1])).toHaveLength(1);
  });

  it("lists the referenced stages of a quest", async () => {
    await actAs(db, "authenticated", A);
    const { rows } = await db.query<{ id: string }>("select public.referenced_stage_ids($1) as id", [ID.questA1]);
    expect(rows.map((r) => r.id)).toEqual([ID.stageA1]);
  });

  it("still removes stages when their quest or user is deleted", async () => {
    await actAs(db, "authenticated", A);
    await db.query("delete from public.quests where id = $1", [ID.questA1]);
    await db.exec("reset role");
    expect(await sql("select 1 from public.quest_stages where quest_id = $1", [ID.questA1])).toHaveLength(0);

    await db.exec("delete from auth.users where id = '" + A + "'");
    expect(await sql("select 1 from public.quest_stages where owner_id = $1", [A])).toHaveLength(0);
  });

  it("keeps at least one stage on the path", async () => {
    const before = await currentPayload(ID.questA1);
    const none = await save(A, ID.questA1, {
      ...before,
      stages: [],
      archiveStageIds: [ID.stageA1, ID.stageA2],
    });
    expect(none.error?.message).toBe("invalid_payload");
    expect((await stagesOf(ID.questA1)).every((s) => s.archived_at === null)).toBe(true);
  });

  it("treats a stage left out of the payload as invalid, never as a delete", async () => {
    const before = await currentPayload(ID.questA1);
    const result = await save(A, ID.questA1, { ...before, stages: [before.stages[0]] });
    expect(result.error?.message).toBe("invalid_payload");
    expect(await stagesOf(ID.questA1)).toHaveLength(2);
  });

  it("does not take an archived stage back into the path through a save", async () => {
    const before = await currentPayload(ID.questA1);
    await save(A, ID.questA1, { ...before, stages: [before.stages[1]], archiveStageIds: [ID.stageA1] });

    const next = await currentPayload(ID.questA1);
    const sneaky = await save(A, ID.questA1, {
      ...next,
      stages: [...next.stages, { id: ID.stageA1, name: "Back again" }],
    });
    expect(sneaky.error?.message).toBe("invalid_payload");
    const again = await save(A, ID.questA1, { ...next, deleteStageIds: [ID.stageA1] });
    expect(again.error?.message).toBe("invalid_payload");
  });
});

describe("conflicts and atomicity", () => {
  it("refuses a second save of the same revision and leaves the first intact", async () => {
    const before = await currentPayload(ID.questA1);
    const first = await save(A, ID.questA1, { ...before, title: "First editor" });
    expect(first.error).toBeNull();

    const second = await save(A, ID.questA1, {
      ...before,
      title: "Second editor",
      stages: [{ name: "Only in the second save" }],
    });
    expect(second.error?.message).toBe("stale_revision");

    const quest = await questRow(ID.questA1);
    expect(quest).toMatchObject({ title: "First editor", revision: 2 });
    expect((await stagesOf(ID.questA1)).map((s) => s.title)).toEqual(["A stage 1", "A stage 2"]);
  });

  it("rolls everything back when a later part of the save fails", async () => {
    const before = await currentPayload(ID.questA1);
    const result = await save(A, ID.questA1, {
      ...before,
      title: "Half done",
      stages: [
        { ...before.stages[0], name: "Renamed", criteria: [{ text: "New criterion" }] },
        { ...before.stages[1], skillIds: [ID.skillB1] },
      ],
    });
    expect(result.error?.message).toBe("skill_not_found");

    expect(await questRow(ID.questA1)).toMatchObject({ title: "A quest one", revision: 1 });
    expect((await stagesOf(ID.questA1)).map((s) => s.title)).toEqual(["A stage 1", "A stage 2"]);
    expect(await sql("select 1 from public.stage_criteria where description = 'New criterion'")).toHaveLength(0);
  });

  it("rolls back when a restricting reference stops a criterion from being removed", async () => {
    // Stands in for a later table that points at criteria.
    await db.exec(`
      create table public.criterion_refs (
        id uuid primary key default gen_random_uuid(),
        criterion_id uuid not null references public.stage_criteria (id) on delete restrict
      )`);
    await db.query("insert into public.criterion_refs (criterion_id) values ($1)", [ID.criterionA1]);
    try {
      const before = await currentPayload(ID.questA1);
      const result = await save(A, ID.questA1, {
        ...before,
        title: "Should not stick",
        stages: [{ ...before.stages[0], criteria: [] }, before.stages[1]],
      });
      // `on delete restrict` raises restrict_violation; the API treats it like 23503.
      expect(result.error?.code).toBe("23001");
      expect((await questRow(ID.questA1)).title).toBe("A quest one");
      expect(await sql("select 1 from public.stage_criteria where id = $1", [ID.criterionA1])).toHaveLength(1);
    } finally {
      await db.exec("reset role; drop table public.criterion_refs");
    }
  });
});

describe("another user's data", () => {
  it("cannot be saved to, whatever the payload says", async () => {
    const mine = await currentPayload(ID.questA1);
    const result = await save(B, ID.questA1, { ...mine, title: "Hijacked" });
    expect(result.error?.message).toBe("quest_not_found");
    expect((await questRow(ID.questA1)).title).toBe("A quest one");
  });

  it("is not found in a payload for one's own quest: stages, criteria and skills", async () => {
    const own = await currentPayload(ID.questB1);

    const stage = await save(B, ID.questB1, {
      ...own,
      stages: [...own.stages, { id: ID.stageA1, name: "Not mine" }],
    });
    expect(stage.error?.message).toBe("stage_not_found");

    const archive = await save(B, ID.questB1, { ...own, archiveStageIds: [ID.stageA1] });
    expect(archive.error?.message).toBe("stage_not_found");

    const del = await save(B, ID.questB1, { ...own, deleteStageIds: [ID.stageA2] });
    expect(del.error?.message).toBe("stage_not_found");

    const criterion = await save(B, ID.questB1, {
      ...own,
      stages: [{ ...own.stages[0], criteria: [{ id: ID.criterionA1, text: "Not mine" }] }],
    });
    expect(criterion.error?.message).toBe("criterion_not_found");

    const skill = await save(B, ID.questB1, {
      ...own,
      stages: [{ ...own.stages[0], skillIds: [ID.skillA1] }],
    });
    expect(skill.error?.message).toBe("skill_not_found");

    expect(await stagesOf(ID.questA1)).toHaveLength(2);
    expect(await sql("select 1 from public.stage_skills where skill_id = $1 and stage_id = $2", [ID.skillA1, ID.stageB1])).toHaveLength(0);
  });

  it("is not found in a payload for one's own quest when the stage belongs to another quest of the same user", async () => {
    const mine = await currentPayload(ID.questA1);
    const result = await save(A, ID.questA1, {
      ...mine,
      stages: [...mine.stages, { id: ID.stageA3, name: "Other quest's stage" }],
    });
    expect(result.error?.message).toBe("stage_not_found");
  });

  it("is invisible to the guard and the reference check", async () => {
    await actAs(db, "authenticated", B);
    const { rows } = await db.query<{ id: string }>("select public.referenced_stage_ids($1) as id", [ID.questA1]);
    expect(rows).toHaveLength(0);
    expect((await db.query("delete from public.quest_stages where id = $1", [ID.stageA1])).affectedRows).toBe(0);
  });

  it("needs a signed-in user", async () => {
    await actAs(db, "anon");
    await expect(db.query("select public.save_quest(null, $1::jsonb)", [JSON.stringify(BILL_NYE)])).rejects.toMatchObject({
      code: "42501",
    });
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claims', '', false)");
    await expect(db.query("select public.save_quest(null, $1::jsonb)", [JSON.stringify(BILL_NYE)])).rejects.toMatchObject({
      code: "28000",
    });
  });
});
