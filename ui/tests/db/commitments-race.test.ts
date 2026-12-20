// The concurrency guarantees of B005, proven with separate connections to a real
// Postgres server. PGlite has a single connection, so it cannot hold one
// transaction open while another one runs. This starts an embedded Postgres on a
// free local port, applies the real migrations, and signs each connection in as
// a user the way Supabase does: the `authenticated` role plus request.jwt.claims.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { A, B, BOOTSTRAP, ID, migrationNames, seed } from "./helpers";
import { readFileSync } from "node:fs";

const STALE = "QW002";

let server: EmbeddedPostgres;
let dir: string;
let port: number;
const clients: pg.Client[] = [];
const serverLog: string[] = [];

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address() as { port: number };
      probe.close(() => resolve(free));
    });
  });

async function connect(user: string | null = null) {
  const client = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "password",
    database: "questward",
  });
  await client.connect();
  clients.push(client);
  if (user) {
    await client.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ sub: user }),
    ]);
    await client.query("set role authenticated");
  }
  return client;
}

const pid = async (client: pg.Client) =>
  (await client.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0].pid;

/** Resolves once the backend is waiting on a lock, so the race is really on. */
async function waitUntilBlocked(admin: pg.Client, backend: number) {
  for (let i = 0; i < 200; i++) {
    const { rowCount } = await admin.query(
      "select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'",
      [backend]
    );
    if (rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("The second request never waited for the first one");
}

const outcome = (run: Promise<unknown>) =>
  run.then(
    () => "ok" as const,
    (error: { code?: string }) => error.code ?? "error"
  );

let admin: pg.Client;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "questward-pg-"));
  port = await freePort();
  server = new EmbeddedPostgres({
    databaseDir: join(dir, "data"),
    user: "postgres",
    password: "password",
    port,
    persistent: false,
    // TCP on localhost only: no socket file to create or leave behind.
    postgresFlags: ["-c", "unix_socket_directories=", "-c", "listen_addresses=127.0.0.1"],
    onLog: (message) => void serverLog.push(String(message)),
    onError: (message) => void serverLog.push(String(message)),
  });
  try {
    await server.initialise();
    await server.start();
    await server.createDatabase("questward");
  } catch (error) {
    // embedded-postgres rejects without a message; its output says why.
    throw new Error(`Embedded Postgres did not start:\n${serverLog.join("")}`, { cause: error });
  }

  admin = await connect();
  await admin.query(BOOTSTRAP);
  for (const name of migrationNames()) {
    await admin.query(readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8"));
  }
}, 180_000);

beforeEach(async () => {
  // seed() only needs exec(), which a pg client does as a simple query.
  await seed({ exec: (text: string) => admin.query(text) } as unknown as PGlite);
  await admin.query("reset role");
  await admin.query("delete from public.commitment_state");
  await admin.query("delete from public.decision_events");
});

afterAll(async () => {
  await Promise.allSettled(clients.map((client) => client.end()));
  await server?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
}, 60_000);

const activate = (client: pg.Client, id: string, role: string, revision: number) =>
  client.query("select public.activate_subquest($1, $2, $3)", [id, role, revision]);

const active = async () =>
  (
    await admin.query<{ id: string; active_role: string }>(
      "select id, active_role from public.subquests where owner_id = $1 and status = 'active' order by active_role",
      [A]
    )
  ).rows;

describe("two connections for the same user", () => {
  it("lets one request for the last free role win while the other waits and is refused", async () => {
    const first = await connect(A);
    const second = await connect(A);
    const secondPid = await pid(second);

    await first.query("begin");
    await activate(first, ID.subquestA1, "primary", 0); // holds the user's lock, uncommitted

    const blocked = outcome(activate(second, ID.subquestA2, "primary", 0));
    await waitUntilBlocked(admin, secondPid);

    await first.query("commit");

    expect(await blocked).toBe(STALE);
    expect(await active()).toEqual([{ id: ID.subquestA1, active_role: "primary" }]);
  }, 30_000);

  it("gives the last secondary slot to one of two requests", async () => {
    const setup = await connect(A);
    await activate(setup, ID.subquestA1, "primary", 0);
    const first = await connect(A);
    const second = await connect(A);
    const secondPid = await pid(second);

    await first.query("begin");
    await activate(first, ID.subquestA2, "secondary", 1);
    const blocked = outcome(activate(second, ID.subquestA3, "secondary", 1));
    await waitUntilBlocked(admin, secondPid);
    await first.query("commit");

    expect(await blocked).toBe(STALE);
    expect(await active()).toEqual([
      { id: ID.subquestA1, active_role: "primary" },
      { id: ID.subquestA2, active_role: "secondary" },
    ]);
  }, 30_000);

  it("leaves nothing from the loser when the first request rolls back", async () => {
    const first = await connect(A);
    const second = await connect(A);
    const secondPid = await pid(second);

    await first.query("begin");
    await activate(first, ID.subquestA1, "primary", 0);
    const waiting = outcome(activate(second, ID.subquestA2, "primary", 0));
    await waitUntilBlocked(admin, secondPid);
    await first.query("rollback");

    // The first change never happened, so the revision the second one sent is current.
    expect(await waiting).toBe("ok");
    expect(await active()).toEqual([{ id: ID.subquestA2, active_role: "primary" }]);
  }, 30_000);

  it("yields at most one success when both fire at once", async () => {
    for (let round = 0; round < 5; round++) {
      await admin.query("reset role");
      await admin.query("delete from public.decision_events");
      await admin.query("delete from public.commitment_state");
      await admin.query(
        "update public.subquests set status = 'backlog', active_role = null where owner_id = $1",
        [A]
      );
      const x = await connect(A);
      const y = await connect(A);

      const results = await Promise.all([
        outcome(activate(x, ID.subquestA1, "primary", 0)),
        outcome(activate(y, ID.subquestA2, "primary", 0)),
      ]);

      expect(results.filter((r) => r === "ok")).toHaveLength(1);
      expect(results.filter((r) => r === STALE)).toHaveLength(1);
      expect(await active()).toHaveLength(1);
    }
  }, 60_000);

  it("takes turns between a replacement and a release of the same project", async () => {
    const setup = await connect(A);
    await activate(setup, ID.subquestA1, "primary", 0);
    const x = await connect(A);
    const y = await connect(A);

    const results = await Promise.all([
      outcome(x.query("select public.replace_subquest($1, $2, 'primary', 1, null)", [ID.subquestA1, ID.subquestA2])),
      outcome(y.query("select public.release_subquest($1, 'paused', 1, null)", [ID.subquestA1])),
    ]);

    expect(results.filter((r) => r === "ok")).toHaveLength(1);
    expect((await active()).length).toBeLessThanOrEqual(1);
  }, 30_000);
});

describe("two users", () => {
  it("do not wait for each other", async () => {
    const mine = await connect(A);
    const theirs = await connect(B);

    await mine.query("begin");
    await activate(mine, ID.subquestA1, "primary", 0); // A's transaction stays open

    // B's request must finish while A's is still open.
    await expect(activate(theirs, ID.subquestB1, "primary", 0)).resolves.toBeDefined();

    await mine.query("commit");
    const { rows } = await admin.query("select owner_id from public.subquests where status = 'active' order by owner_id");
    expect(rows).toHaveLength(2);
  }, 30_000);
});
