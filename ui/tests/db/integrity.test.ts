// Constraints that hold even when row-level security is bypassed: these tests
// run as the superuser. SQLSTATEs are what feature code will map to HTTP codes:
// 23505 duplicate or capacity, 23503 and 23514 invalid association or input.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, ID, actAs, migratedDb, seed, sqlState, uuid } from "./helpers";

const FOREIGN_KEY = "23503";
const CHECK = "23514";
const UNIQUE = "23505";

let db: PGlite;

beforeAll(async () => {
  db = await migratedDb();
}, 30_000);

beforeEach(async () => {
  await seed(db);
});

afterAll(() => db.close());

const run = (sql: string, params: unknown[] = []) =>
  sqlState(db.query(sql, params));

// PGlite runs in WASM and its clock only has millisecond resolution (Postgres
// itself has microseconds), so two writes in the same millisecond get the same
// updated_at. Wait between writes that must be told apart.
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe("wrong-parent and foreign-owner associations", () => {
  it("accepts a current stage from the quest's own stages", async () => {
    expect(
      await run(
        "update public.quests set current_stage_id = $1 where id = $2",
        [ID.stageA1, ID.questA1]
      )
    ).toBeNull();
  });

  it("rejects a current stage from another quest of the same owner", async () => {
    expect(
      await run(
        "update public.quests set current_stage_id = $1 where id = $2",
        [ID.stageA3, ID.questA1]
      )
    ).toBe(FOREIGN_KEY);
  });

  it("rejects a current stage from another owner's quest", async () => {
    expect(
      await run(
        "update public.quests set current_stage_id = $1 where id = $2",
        [ID.stageB1, ID.questA1]
      )
    ).toBe(FOREIGN_KEY);
  });

  it("clears the current stage when that stage is deleted", async () => {
    await db.query(
      "update public.quests set current_stage_id = $1 where id = $2",
      [ID.stageA2, ID.questA1]
    );
    await db.query("delete from public.quest_stages where id = $1", [
      ID.stageA2,
    ]);
    const { rows } = await db.query(
      "select current_stage_id from public.quests where id = $1",
      [ID.questA1]
    );
    expect(rows).toEqual([{ current_stage_id: null }]);
  });

  it.each([
    [
      "a stage under another owner's quest",
      `insert into public.quest_stages (owner_id, quest_id, title, position)
       values ('${B}', '${ID.questA1}', 'x', 9)`,
    ],
    [
      "a stage claiming A's quest for B's owner id",
      `insert into public.quest_stages (owner_id, quest_id, title, position)
       values ('${A}', '${ID.questB1}', 'x', 9)`,
    ],
    [
      "a criterion under another owner's stage",
      `insert into public.stage_criteria (owner_id, stage_id, description, position)
       values ('${B}', '${ID.stageA1}', 'x', 9)`,
    ],
    [
      "a stage-skill link to another owner's skill",
      `insert into public.stage_skills (owner_id, stage_id, skill_id)
       values ('${A}', '${ID.stageA2}', '${ID.skillB1}')`,
    ],
    [
      "a stage-skill link to another owner's stage",
      `insert into public.stage_skills (owner_id, stage_id, skill_id)
       values ('${A}', '${ID.stageB1}', '${ID.skillA1}')`,
    ],
    [
      "a stage-skill link owned by a third party",
      `insert into public.stage_skills (owner_id, stage_id, skill_id)
       values ('${B}', '${ID.stageA2}', '${ID.skillA1}')`,
    ],
    [
      "a subquest under another owner's quest",
      `insert into public.subquests (owner_id, quest_id, stage_id, title, outcome)
       values ('${A}', '${ID.questB1}', '${ID.stageB1}', 'x', 'y')`,
    ],
    [
      "a subquest whose stage belongs to another quest of the same owner",
      `insert into public.subquests (owner_id, quest_id, stage_id, title, outcome)
       values ('${A}', '${ID.questA1}', '${ID.stageA3}', 'x', 'y')`,
    ],
    [
      "a subquest whose stage belongs to another owner",
      `insert into public.subquests (owner_id, quest_id, stage_id, title, outcome)
       values ('${A}', '${ID.questA1}', '${ID.stageB1}', 'x', 'y')`,
    ],
    [
      "a dependency on another owner's subquest",
      `insert into public.subquest_dependencies (owner_id, subquest_id, depends_on_id)
       values ('${A}', '${ID.subquestA1}', '${ID.subquestB1}')`,
    ],
    [
      "a dependency from another owner's subquest",
      `insert into public.subquest_dependencies (owner_id, subquest_id, depends_on_id)
       values ('${A}', '${ID.subquestB1}', '${ID.subquestA1}')`,
    ],
    [
      "a milestone under another owner's subquest",
      `insert into public.milestones (owner_id, subquest_id, title, outcome, position)
       values ('${B}', '${ID.subquestA1}', 'x', 'y', 9)`,
    ],
  ])("rejects %s", async (_name, sql) => {
    expect(await run(sql)).toBe(FOREIGN_KEY);
  });

  it("rejects moving a subquest to a quest that does not own its stage", async () => {
    expect(
      await run("update public.subquests set quest_id = $1 where id = $2", [
        ID.questA2,
        ID.subquestA1,
      ])
    ).toBe(FOREIGN_KEY);
  });

  it("rejects moving a stage away from the quest its subquests use", async () => {
    expect(
      await run("update public.quest_stages set quest_id = $1 where id = $2", [
        ID.questA2,
        ID.stageA1,
      ])
    ).toBe(FOREIGN_KEY);
  });

  it("rejects deleting a stage that still has subquests", async () => {
    expect(
      await run("delete from public.quest_stages where id = $1", [ID.stageA1])
    ).toBe(FOREIGN_KEY);
  });

  it("rejects a dependency on itself and a repeated dependency", async () => {
    expect(
      await run(
        `insert into public.subquest_dependencies (owner_id, subquest_id, depends_on_id)
         values ($1, $2, $2)`,
        [A, ID.subquestA1]
      )
    ).toBe(CHECK);
    expect(
      await run(
        `insert into public.subquest_dependencies (owner_id, subquest_id, depends_on_id)
         values ($1, $2, $3)`,
        [A, ID.subquestA2, ID.subquestA1]
      )
    ).toBe(UNIQUE);
  });

  it("rejects changing a row's owner", async () => {
    await expect(
      db.query("update public.skills set owner_id = $1 where id = $2", [
        B,
        ID.skillA1,
      ])
    ).rejects.toThrow(/owner_id cannot be changed/);
  });
});

describe("stage and skill uniqueness", () => {
  it("rejects a repeated stage position in a quest, but allows it in another", async () => {
    expect(
      await run(
        `insert into public.quest_stages (owner_id, quest_id, title, position)
         values ($1, $2, 'x', 1)`,
        [A, ID.questA1]
      )
    ).toBe(UNIQUE);
    expect(
      await run(
        `insert into public.quest_stages (owner_id, quest_id, title, position)
         values ($1, $2, 'x', 1)`,
        [A, ID.questA2]
      )
    ).toBeNull();
  });

  it("lets two stages swap positions inside one transaction", async () => {
    await db.exec(`
      begin;
      set constraints public.quest_stages_quest_id_position_key deferred;
      update public.quest_stages set position = 1 where id = '${ID.stageA1}';
      update public.quest_stages set position = 0 where id = '${ID.stageA2}';
      commit;
    `);
    const { rows } = await db.query(
      "select id from public.quest_stages where quest_id = $1 order by position",
      [ID.questA1]
    );
    expect(rows).toEqual([{ id: ID.stageA2 }, { id: ID.stageA1 }]);
  });

  it("rejects a skill name the owner already has, ignoring case", async () => {
    expect(
      await run("insert into public.skills (owner_id, name) values ($1, 'wRiTiNg')", [A])
    ).toBe(UNIQUE);
    expect(
      await run("insert into public.skills (owner_id, name) values ($1, 'Drawing')", [A])
    ).toBeNull();
  });

  it("links a skill to a stage only once", async () => {
    expect(
      await run(
        `insert into public.stage_skills (owner_id, stage_id, skill_id)
         values ($1, $2, $3)`,
        [A, ID.stageA1, ID.skillA1]
      )
    ).toBe(UNIQUE);
  });
});

describe("active roles", () => {
  const activate = (id: string, role: string) =>
    run(
      "update public.subquests set status = 'active', active_role = $2 where id = $1",
      [id, role]
    );

  it("allows one primary and one secondary per user", async () => {
    expect(await activate(ID.subquestA1, "primary")).toBeNull();
    expect(await activate(ID.subquestA2, "secondary")).toBeNull();
  });

  it("rejects a second primary, even in another quest", async () => {
    expect(await activate(ID.subquestA1, "primary")).toBeNull();
    expect(await activate(ID.subquestA2, "primary")).toBe(UNIQUE);
    expect(await activate(ID.subquestA3, "primary")).toBe(UNIQUE);
  });

  it("rejects a second secondary, even in another quest", async () => {
    // A secondary needs a primary (B005's deferred trigger), so there is one.
    expect(await activate(ID.subquestA1, "primary")).toBeNull();
    expect(await activate(ID.subquestA2, "secondary")).toBeNull();
    expect(await activate(ID.subquestA3, "secondary")).toBe(UNIQUE);
  });

  it("rejects a third active subquest whatever its role", async () => {
    await activate(ID.subquestA1, "primary");
    await activate(ID.subquestA2, "secondary");
    await db.query(
      `insert into public.subquests (id, owner_id, quest_id, stage_id, title, outcome)
       values ($1, $2, $3, $4, 'x', 'y')`,
      [uuid(900), A, ID.questA1, ID.stageA1]
    );
    expect(await activate(uuid(900), "primary")).toBe(UNIQUE);
    expect(await activate(uuid(900), "secondary")).toBe(UNIQUE);
  });

  it("allows another user's primary and secondary alongside", async () => {
    expect(await activate(ID.subquestA1, "primary")).toBeNull();
    expect(await activate(ID.subquestB1, "primary")).toBeNull();
    expect(await activate(ID.subquestB2, "secondary")).toBeNull();
  });

  it("frees the role when the subquest is paused", async () => {
    await activate(ID.subquestA1, "primary");
    expect(
      await run(
        "update public.subquests set status = 'paused', active_role = null where id = $1",
        [ID.subquestA1]
      )
    ).toBeNull();
    expect(await activate(ID.subquestA2, "primary")).toBeNull();
  });

  it("allows many inactive subquests", async () => {
    expect(
      await run("update public.subquests set status = 'paused' where owner_id = $1", [A])
    ).toBeNull();
    expect(
      await run(
        "update public.subquests set status = 'completed', completed_at = now() where owner_id = $1",
        [A]
      )
    ).toBeNull();
  });

  it.each([
    ["active without a role", "status = 'active', active_role = null"],
    ["a role while backlog", "status = 'backlog', active_role = 'primary'"],
    ["a role while paused", "status = 'paused', active_role = 'secondary'"],
    ["a role while archived", "status = 'archived', active_role = 'primary'"],
    ["a role while completed", "status = 'completed', active_role = 'primary'"],
  ])("rejects %s", async (_name, set) => {
    expect(
      await run(`update public.subquests set ${set} where id = $1`, [
        ID.subquestA1,
      ])
    ).toBe(CHECK);
  });

  it.each([
    ["a role outside primary and secondary", "status = 'active', active_role = 'tertiary'"],
    ["an unknown status", "status = 'someday'"],
    ["an unknown importance", "importance = 'urgent'"],
  ])("rejects %s", async (_name, set) => {
    expect(
      await run(`update public.subquests set ${set} where id = $1`, [
        ID.subquestA1,
      ])
    ).toBe(CHECK);
  });
});

describe("value checks", () => {
  it.each([
    ["a quest status", "update public.quests set status = 'done'"],
    ["a criterion assessment", "update public.stage_criteria set assessment = 'maybe'"],
    ["a blank stage title", "update public.quest_stages set title = '  '"],
    ["a negative stage position", "update public.quest_stages set position = -1"],
    ["a blank milestone outcome", "update public.milestones set outcome = ''"],
    ["a blank skill name", "update public.skills set name = ' '"],
  ])("rejects %s", async (_name, sql) => {
    expect(await run(sql)).toBe(CHECK);
  });

  it("stores the defaults the spec names", async () => {
    const { rows } = await db.query(
      `select q.status as quest_status, s.status, s.active_role, s.importance,
              st.assessed_available, c.assessment
       from public.subquests s
       join public.quests q on q.id = s.quest_id
       join public.quest_stages st on st.id = s.stage_id
       join public.stage_criteria c on c.stage_id = st.id
       where s.id = $1`,
      [ID.subquestA1]
    );
    expect(rows).toEqual([
      {
        quest_status: "active",
        status: "backlog",
        active_role: null,
        importance: null,
        assessed_available: false,
        assessment: "not_assessed",
      },
    ]);
  });
});

describe("updated_at and revision", () => {
  const TABLES = [
    ["quests", ID.questA1, "title = 'Renamed'"],
    ["quest_stages", ID.stageA1, "title = 'Renamed'"],
    ["stage_criteria", ID.criterionA1, "description = 'Renamed'"],
    ["skills", ID.skillA1, "name = 'Renamed'"],
    ["subquests", ID.subquestA1, "title = 'Renamed'"],
    ["milestones", ID.milestoneA1, "title = 'Renamed'"],
  ] as const;

  type Meta = { revision: number; created_at: string; updated_at: string };
  const meta = async (table: string, id: string) =>
    (
      await db.query<Meta>(
        `select revision, created_at::text, updated_at::text from public.${table} where id = $1`,
        [id]
      )
    ).rows[0];

  it.each(TABLES)("%s advances on every update", async (table, id, set) => {
    const before = await meta(table, id);
    expect(before.revision).toBe(1);

    await tick();
    await db.query(`update public.${table} set ${set} where id = $1`, [id]);
    const once = await meta(table, id);
    await tick();
    await db.query(`update public.${table} set ${set} where id = $1`, [id]);
    const twice = await meta(table, id);

    expect(once.revision).toBe(2);
    expect(twice.revision).toBe(3);
    expect(Date.parse(once.updated_at)).toBeGreaterThan(Date.parse(before.updated_at));
    expect(Date.parse(twice.updated_at)).toBeGreaterThan(Date.parse(once.updated_at));
    expect(twice.created_at).toBe(before.created_at);
  });

  it.each(TABLES)("%s ignores a revision or timestamps sent by the client", async (table, id, set) => {
    const before = await meta(table, id);
    await tick();
    await db.query(
      `update public.${table}
       set ${set}, revision = 99, created_at = '2000-01-01', updated_at = '2000-01-01'
       where id = $1`,
      [id]
    );
    const after = await meta(table, id);

    expect(after.revision).toBe(2);
    expect(after.created_at).toBe(before.created_at);
    expect(Date.parse(after.updated_at)).toBeGreaterThan(Date.parse(before.updated_at));
  });

  it.each(TABLES)("%s: an update carrying a stale revision changes no rows", async (table, id, set) => {
    await db.query(`update public.${table} set ${set} where id = $1`, [id]);

    const stale = await db.query(
      `update public.${table} set ${set} where id = $1 and revision = $2`,
      [id, 1]
    );
    expect(stale.affectedRows).toBe(0);
    expect((await meta(table, id)).revision).toBe(2);

    const current = await db.query(
      `update public.${table} set ${set} where id = $1 and revision = $2`,
      [id, 2]
    );
    expect(current.affectedRows).toBe(1);
    expect((await meta(table, id)).revision).toBe(3);
  });

  it("also holds for a signed-in owner", async () => {
    await actAs(db, "authenticated", A);
    const stale = await db.query(
      "update public.quests set title = 'x' where id = $1 and revision = 5",
      [ID.questA1]
    );
    expect(stale.affectedRows).toBe(0);
  });

  it.each([
    ["stage_skills", ID.stageSkillA1],
    ["subquest_dependencies", ID.dependencyA1],
  ])("%s advances updated_at", async (table, id) => {
    const read = () =>
      db.query<{ updated_at: string }>(
        `select updated_at::text from public.${table} where id = $1`,
        [id]
      );
    const first = (await read()).rows[0].updated_at;
    await tick();
    await db.query(`update public.${table} set updated_at = '2000-01-01' where id = $1`, [id]);
    const second = (await read()).rows[0].updated_at;
    expect(Date.parse(second)).toBeGreaterThan(Date.parse(first));
  });
});

describe("stage display status", () => {
  const displayed = async () => {
    const { rows } = await db.query<{ id: string; display_status: string }>(
      `select id, display_status from public.quest_stage_display
       where quest_id = $1 order by position`,
      [ID.questA1]
    );
    return Object.fromEntries(rows.map((row) => [row.id, row.display_status]));
  };

  const [s1, s2, s3, s4] = [uuid(910), uuid(911), uuid(912), uuid(913)];

  beforeEach(async () => {
    await db.query("delete from public.subquests where quest_id = $1", [ID.questA1]);
    await db.query("delete from public.quest_stages where quest_id = $1", [ID.questA1]);
    await db.exec(`
      insert into public.quest_stages
        (id, owner_id, quest_id, title, position, assessed_available, completed_at) values
        ('${s1}', '${A}', '${ID.questA1}', 'current', 0, true, now()),
        ('${s2}', '${A}', '${ID.questA1}', 'completed', 1, true, now()),
        ('${s3}', '${A}', '${ID.questA1}', 'available', 2, true, null),
        ('${s4}', '${A}', '${ID.questA1}', 'later', 3, false, null);
      update public.quests set current_stage_id = '${s1}' where id = '${ID.questA1}';
    `);
  });

  it("returns current, else completed, else available, else later", async () => {
    expect(await displayed()).toEqual({
      [s1]: "current",
      [s2]: "completed",
      [s3]: "available",
      [s4]: "later",
    });
  });

  it("shows no stage as current when the quest has none", async () => {
    await db.query("update public.quests set current_stage_id = null where id = $1", [
      ID.questA1,
    ]);
    expect(await displayed()).toEqual({
      [s1]: "completed",
      [s2]: "completed",
      [s3]: "available",
      [s4]: "later",
    });
  });

  it("follows the quest's current stage as it moves", async () => {
    await db.query("update public.quests set current_stage_id = $1 where id = $2", [
      s4,
      ID.questA1,
    ]);
    expect((await displayed())[s4]).toBe("current");
    expect((await displayed())[s1]).toBe("completed");
  });

  it("is not affected by another quest's current stage", async () => {
    await db.query("update public.quests set current_stage_id = $1 where id = $2", [
      ID.stageA3,
      ID.questA2,
    ]);
    expect((await displayed())[s1]).toBe("current");
  });
});

describe("deleting a user", () => {
  const OWNED = [
    "quests",
    "quest_stages",
    "stage_criteria",
    "skills",
    "stage_skills",
    "subquests",
    "subquest_dependencies",
    "milestones",
    "evidence_links",
  ];

  it("removes everything they own and nothing else", async () => {
    // Make the tree as tangled as it can be before deleting.
    await db.query(
      "update public.quests set current_stage_id = $1 where id = $2",
      [ID.stageA1, ID.questA1]
    );
    await db.query(
      "update public.subquests set status = 'active', active_role = 'primary' where id = $1",
      [ID.subquestA1]
    );

    await db.query("delete from auth.users where id = $1", [A]);

    for (const table of OWNED) {
      const { rows } = await db.query<{ owner_id: string }>(
        `select distinct owner_id from public.${table}`
      );
      expect(rows, table).toEqual([{ owner_id: B }]);
    }
  });
});
