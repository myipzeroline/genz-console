import { afterEach, describe, expect, it, vi } from "vitest";
import { closePool, withLock } from "./index";

/** MariaDB's named locks belong to the whole server, whatever database a connection is on. */
const server = vi.hoisted(() => ({ locks: new Map<string, number>(), connections: 0 }));

vi.mock("mysql2/promise", () => ({
  default: {
    createPool({ uri }: { uri: string }) {
      const database = new URL(uri).pathname.slice(1);
      return {
        on() {},
        async end() {},
        async getConnection() {
          const id = ++server.connections;
          return {
            release() {},
            async query(sql: string, [name]: [string]) {
              const lock = sql.includes("DATABASE()") ? `${database}:${name}` : name;
              if (sql.includes("GET_LOCK")) {
                if (server.locks.has(lock) && server.locks.get(lock) !== id) return [[{ got: 0 }]];
                server.locks.set(lock, id);
                return [[{ got: 1 }]];
              }
              if (sql.includes("IS_USED_LOCK")) return [[{ mine: server.locks.get(lock) === id ? 1 : 0 }]];
              if (server.locks.get(lock) === id) server.locks.delete(lock);
              return [[{}]];
            },
          };
        },
      };
    },
  },
}));

const on = (database: string) => vi.stubEnv("DATABASE_URL", `mariadb://u:p@db.invalid/${database}`);

afterEach(async () => {
  await closePool();
  vi.unstubAllEnvs();
  server.locks.clear();
});

describe("withLock", () => {
  it("lets two sites on one server hold the same name, each on its own database", async () => {
    on("site_a");
    const a = await withLock("genz-console:line", async (heldByA) => {
      on("site_b");
      const b = await withLock("genz-console:line", async (heldByB) => [await heldByA(), await heldByB()]);
      return b;
    });
    expect(a).toEqual({ ran: true, value: { ran: true, value: [true, true] } });
    expect(server.locks.size).toBe(0);
  });

  it("still lets only one holder work on the same database", async () => {
    on("site_a");
    const a = await withLock("genz-console:line", () => withLock("genz-console:line", async () => "second"));
    expect(a).toEqual({ ran: true, value: { ran: false } });
  });
});
