import { AsyncLocalStorage } from "node:async_hooks";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
const cache = globalThis as unknown as {
  dbPool?: pg.Pool;
  dbLocal?: Promise<PGlite>;
  citadelBackfill?: Promise<void>;
  citadelBackfilling?: boolean;
};

async function ensureLegacyBackfill(): Promise<void> {
  if (cache.citadelBackfilling) return;
  cache.citadelBackfill ??= (async () => {
    cache.citadelBackfilling = true;
    try {
      const mod = await import("./stock-store");
      await mod.ensureLegacyStockBackfill();
    } finally {
      cache.citadelBackfilling = false;
    }
  })().catch((error: unknown) => {
    cache.citadelBackfill = undefined;
    throw error;
  });
  await cache.citadelBackfill;
}

type QueryFn = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;
const txStore = new AsyncLocalStorage<QueryFn>();

async function getPool(): Promise<pg.Pool> {
  cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
  return cache.dbPool;
}

async function getLocal(): Promise<PGlite> {
  const building =
    process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
  if (published && !building) {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  cache.dbLocal ??= startLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return cache.dbLocal;
}

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const tx = txStore.getStore();
  if (tx) return tx<T>(text, params);
  if (databaseUrl !== "") {
    await getPool();
    await ensureLegacyBackfill();
    return ((await (await getPool()).query(text, params)).rows as T[]);
  }
  await getLocal();
  await ensureLegacyBackfill();
  return (await (await getLocal()).query<T>(text, params)).rows;
}

export async function withTransaction<T>(fn: () => Promise<T>): Promise<T> {
  if (txStore.getStore()) return fn();

  if (databaseUrl !== "") {
    await ensureLegacyBackfill();
    const client = await (await getPool()).connect();
    const query: QueryFn = async <T>(text: string, params: unknown[] = []) => (await client.query(text, params)).rows as T[];
    try {
      await client.query("BEGIN");
      const result = await txStore.run(query, fn);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  const db = await getLocal();
  await ensureLegacyBackfill();
  return db.transaction(async (tx) => {
    const query: QueryFn = async <T>(text: string, params: unknown[] = []) => (await tx.query(text, params)).rows as T[];
    return txStore.run(query, fn);
  });
}

export function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "23505");
}

export async function withAdvisoryLock<T>(key: number, fn: () => Promise<T>): Promise<T | null> {
  if (databaseUrl === "") return fn();
  const client = await (await getPool()).connect();
  try {
    const locked = await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [key]);
    if (!locked.rows[0]?.locked) return null;
    try {
      return await fn();
    } finally {
      await client.query("select pg_advisory_unlock($1)", [key]).catch(() => undefined);
    }
  } finally {
    client.release();
  }
}

async function startLocal(): Promise<PGlite> {
  const memory = process.env.NODE_ENV === "production" || Boolean(process.env.VITEST);
  const db = new PGlite(memory ? undefined : ".pglite");
  try {
    await db.exec("create table if not exists schema_migrations (name text primary key)");
    const done = new Set(
      (await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
    );
    const files = (await readdir("migrations").catch(() => [])).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files.filter((f) => !done.has(f))) {
      const migration = await readFile(`migrations/${file}`, "utf8");
      await db.transaction(async (tx) => {
        await tx.exec(migration);
        await tx.query("insert into schema_migrations (name) values ($1)", [file]);
      });
    }
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}
