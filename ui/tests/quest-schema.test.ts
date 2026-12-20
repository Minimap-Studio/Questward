import { describe, expect, it } from "vitest";
import {
  createQuestSchema,
  fieldErrorsOf,
  LIMITS,
  saveQuestSchema,
} from "@/libs/quests/schema";

const valid = { title: "T", purpose: "P", stages: [{ name: "S" }] };
const errorsFor = (body: unknown, schema = createQuestSchema) => {
  const parsed = schema.safeParse(body);
  return parsed.success ? null : fieldErrorsOf(parsed.error);
};

describe("deadline", () => {
  it.each(["2031-02-03", "1999-12-31", "0001-01-01", "2024-02-29"])("accepts %s", (deadline) => {
    expect(errorsFor({ ...valid, deadline })).toBeNull();
  });

  it.each([undefined, null, ""])("treats %s as no deadline", (deadline) => {
    const parsed = createQuestSchema.parse({ ...valid, deadline });
    expect(parsed.deadline).toBeNull();
  });

  it.each(["2031-02-30", "2023-02-29", "2031-13-01", "0000-01-01", "31/01/2031", "2031-1-1", "tomorrow"])(
    "rejects %s",
    (deadline) => {
      expect(errorsFor({ ...valid, deadline })).toEqual({ deadline: "Use a real date, like 2031-02-03." });
    }
  );
});

describe("text", () => {
  it("counts characters, not UTF-16 units, as Postgres does", () => {
    const emoji = "😀".repeat(LIMITS.title);
    expect(errorsFor({ ...valid, title: emoji })).toBeNull();
    expect(errorsFor({ ...valid, title: emoji + "😀" })).toHaveProperty("title");
  });

  it("refuses what Postgres cannot store", () => {
    expect(errorsFor({ ...valid, title: "a\u0000b" })).toHaveProperty("title");
    expect(errorsFor({ ...valid, purpose: "lone \uD800 surrogate" })).toHaveProperty("purpose");
  });

  it("trims, and turns optional text that is missing or null into an empty string", () => {
    const parsed = createQuestSchema.parse({
      ...valid,
      title: "  Padded  ",
      audience: null,
      stages: [{ name: "  Stage  " }],
    });
    expect(parsed.title).toBe("Padded");
    expect(parsed.audience).toBe("");
    expect(parsed.stages[0]).toMatchObject({ name: "Stage", purpose: "", criteria: [], skillIds: [] });
  });

  it("keeps line breaks in long text", () => {
    const parsed = createQuestSchema.parse({ ...valid, purpose: "one\ntwo" });
    expect(parsed.purpose).toBe("one\ntwo");
  });
});

describe("limits", () => {
  it("allow exactly the maximum and refuse one more", () => {
    const stage = (name: string) => ({ name });
    expect(errorsFor({ ...valid, stages: Array.from({ length: 20 }, () => stage("s")) })).toBeNull();
    expect(errorsFor({ ...valid, stages: Array.from({ length: 21 }, () => stage("s")) })).toHaveProperty("stages");
    expect(errorsFor({ ...valid, stages: [stage("x".repeat(120))] })).toBeNull();
    expect(errorsFor({ ...valid, stages: [stage("x".repeat(121))] })).toHaveProperty("stages.0.name");
    expect(errorsFor({ ...valid, stages: [{ name: "s", capabilities: "x".repeat(2001) }] })).toHaveProperty(
      "stages.0.capabilities"
    );
  });
});

describe("saving", () => {
  const save = { ...valid, revision: 1 };

  it("needs a positive whole revision", () => {
    expect(errorsFor(save, saveQuestSchema)).toBeNull();
    for (const revision of [0, -1, 1.5, "1", undefined]) {
      expect(errorsFor({ ...save, revision }, saveQuestSchema)).toHaveProperty("revision");
    }
  });

  it("refuses a stage that is both kept and removed, or removed twice", () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    expect(errorsFor({ ...save, stages: [{ id, name: "S" }], archiveStageIds: [id] }, saveQuestSchema)).toHaveProperty(
      "archiveStageIds.0"
    );
    expect(
      errorsFor({ ...save, archiveStageIds: [id], deleteStageIds: [id] }, saveQuestSchema)
    ).toHaveProperty("deleteStageIds.0");
  });

  it("reports one message per path, the first one", () => {
    const errors = errorsFor({ title: "", purpose: "", stages: [{ name: "" }] });
    expect(errors).toEqual({
      title: "This field is required.",
      purpose: "This field is required.",
      "stages.0.name": "This field is required.",
    });
  });
});
