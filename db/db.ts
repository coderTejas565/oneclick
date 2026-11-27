import "server-only";

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL environment variable is required");
}

// Reuse the pool during Next.js development hot reloads.
const globalForDb = globalThis as typeof globalThis & {
  postgresPool?: Pool;
};

function createPool() {
  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
  });

  pool.on("error", (error) => {
    console.error("Unexpected PostgreSQL pool error:", error);
  });

  return pool;
}

export const pool = globalForDb.postgresPool ?? createPool();

if (process.env.NODE_ENV !== "production") {
  globalForDb.postgresPool = pool;
}

export const db = drizzle(pool, { schema });
