// ui/types/database.ts is written by hand in the format of
// `supabase gen types typescript`. This keeps it in step with the migrations:
// the same tables and views, the same columns, and nullability and defaults
// that agree with what the database says.
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migratedDb } from "./helpers";

type Column = { type: string; optional: boolean };
type Shape = Record<string, Column>;
type Relation = { Row: Shape; Insert?: Shape; Update?: Shape };
type Declared = { Tables: Record<string, Relation>; Views: Record<string, Relation> };

const file = new URL("../../types/database.ts", import.meta.url);

/** Reads the `Database["public"]` type literal out of the source. */
function readDeclared(): Declared {
  const source = ts.createSourceFile(
    "database.ts",
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ES2020,
    true
  );
  const members = (node: ts.TypeNode | undefined) =>
    node && ts.isTypeLiteralNode(node) ? [...node.members] : [];
  const propertyNamed = (node: ts.TypeNode | undefined, name: string) =>
    members(node).find(
      (member): member is ts.PropertySignature =>
        ts.isPropertySignature(member) && member.name.getText() === name
    );
  const shape = (node: ts.TypeNode | undefined): Shape =>
    Object.fromEntries(
      members(node)
        .filter(ts.isPropertySignature)
        .map((member) => [
          member.name.getText(),
          { type: member.type?.getText() ?? "", optional: !!member.questionToken },
        ])
    );
  const relations = (node: ts.TypeNode | undefined) =>
    Object.fromEntries(
      members(node)
        .filter(ts.isPropertySignature)
        .map((member) => [
          member.name.getText(),
          {
            Row: shape(propertyNamed(member.type, "Row")?.type),
            Insert: shape(propertyNamed(member.type, "Insert")?.type),
            Update: shape(propertyNamed(member.type, "Update")?.type),
          },
        ])
    );

  let result: Declared | undefined;
  source.forEachChild((node) => {
    if (ts.isTypeAliasDeclaration(node) && node.name.text === "Database") {
      const pub = propertyNamed(node.type, "public")?.type;
      result = {
        Tables: relations(propertyNamed(pub, "Tables")?.type),
        Views: relations(propertyNamed(pub, "Views")?.type),
      };
    }
  });
  if (!result) throw new Error("Database type not found in types/database.ts");
  return result;
}

const TS_TYPE: Record<string, string> = {
  uuid: "string",
  "uuid[]": "string[]",
  text: "string",
  date: "string",
  "timestamp with time zone": "string",
  "text[]": "string[]",
  integer: "number",
  bigint: "number",
  boolean: "boolean",
  jsonb: "Json",
  "smallint[]": "number[]",
  "time without time zone": "string",
};

type DbColumn = {
  relation: string;
  kind: "r" | "v";
  name: string;
  type: string;
  notnull: boolean;
  hasdefault: boolean;
};

let db: PGlite;
let columns: DbColumn[];

beforeAll(async () => {
  db = await migratedDb();
  const { rows } = await db.query<DbColumn>(
    `select c.relname as relation, c.relkind as kind, a.attname as name,
            format_type(a.atttypid, a.atttypmod) as type,
            a.attnotnull as notnull, a.atthasdef as hasdefault
     from pg_attribute a join pg_class c on c.oid = a.attrelid
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
       and a.attnum > 0 and not a.attisdropped
     order by c.relname, a.attnum`
  );
  columns = rows;
}, 30_000);

afterAll(() => db.close());

const declared = readDeclared();
const onlyKind = (kind: "r" | "v") => columns.filter((c) => c.kind === kind);
const names = (rows: DbColumn[]) => [...new Set(rows.map((c) => c.relation))].sort();

describe("types/database.ts", () => {
  it("declares exactly the tables in the database", () => {
    expect(Object.keys(declared.Tables).sort()).toEqual(names(onlyKind("r")));
  });

  it("declares exactly the views in the database", () => {
    expect(Object.keys(declared.Views).sort()).toEqual(names(onlyKind("v")));
  });

  it("declares exactly the columns of every table and view", () => {
    for (const [group, kind] of [
      ["Tables", "r"],
      ["Views", "v"],
    ] as const) {
      for (const [relation, shapes] of Object.entries(declared[group])) {
        const actual = onlyKind(kind)
          .filter((c) => c.relation === relation)
          .map((c) => c.name)
          .sort();
        expect(Object.keys(shapes.Row).sort(), `${relation} Row`).toEqual(actual);
        if (kind === "r") {
          expect(Object.keys(shapes.Insert!).sort(), `${relation} Insert`).toEqual(actual);
          expect(Object.keys(shapes.Update!).sort(), `${relation} Update`).toEqual(actual);
        }
      }
    }
  });

  it("gives every table column the type, nullability and optionality the database has", () => {
    for (const col of onlyKind("r")) {
      const label = `${col.relation}.${col.name}`;
      const base = TS_TYPE[col.type];
      expect(base, `${label} has a type this test knows (${col.type})`).toBeDefined();
      const table = declared.Tables[col.relation];

      expect(table.Row[col.name].type, `${label} Row`).toBe(
        col.notnull ? base : `${base} | null`
      );
      expect(table.Row[col.name].optional, `${label} Row optional`).toBe(false);

      // Inserts may leave out columns that are nullable or have a default.
      expect(table.Insert![col.name].optional, `${label} Insert optional`).toBe(
        !col.notnull || col.hasdefault
      );
      expect(table.Insert![col.name].type, `${label} Insert`).toBe(
        col.notnull ? base : `${base} | null`
      );

      expect(table.Update![col.name].optional, `${label} Update optional`).toBe(true);
    }
  });

  it("types every view column as nullable, as the generator does", () => {
    for (const col of onlyKind("v")) {
      const base = TS_TYPE[col.type] ?? "string";
      expect(declared.Views[col.relation].Row[col.name].type, `${col.relation}.${col.name}`).toBe(
        `${base} | null`
      );
    }
  });
});
