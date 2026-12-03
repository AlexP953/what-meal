import "server-only";
import mongoose from "mongoose";
import { getDatabaseConfig } from "@/server/config";
import { DatabaseConnectionError } from "@/server/access-diagnostics";

export { DatabaseConnectionError } from "@/server/access-diagnostics";

type Cache = { pending: Promise<typeof mongoose> | null };
const mongoGlobal = globalThis as typeof globalThis & { whatMealMongo?: Cache };
const cache = mongoGlobal.whatMealMongo ??= { pending: null };

export function dbConnect(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose);
  if (cache.pending) return cache.pending;
  const { uri, dbName } = getDatabaseConfig();
  // https://mongoosejs.com/docs/connections.html#serverSelectionTimeoutMS
  cache.pending = mongoose.connect(uri, {
    dbName,
    bufferCommands: false,
    serverSelectionTimeoutMS: 5000,
  }).then(
    (connection) => { cache.pending = null; return connection; },
    (error: unknown) => { cache.pending = null; throw new DatabaseConnectionError(error); },
  );
  return cache.pending;
}
