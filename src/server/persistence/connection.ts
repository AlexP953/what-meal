import "server-only";
import mongoose from "mongoose";
import { getDatabaseConfig } from "@/server/config";
import { describeMongoTarget, logDiagnostic } from "@/server/diagnostics";

type Cache = { pending: Promise<typeof mongoose> | null };
const mongoGlobal = globalThis as typeof globalThis & { whatMealMongo?: Cache };
const cache = mongoGlobal.whatMealMongo ??= { pending: null };

export class DatabaseConnectionError extends Error {
  constructor() {
    super("MongoDB connection failed");
    this.name = "DatabaseConnectionError";
  }
}

export function dbConnect(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose);
  if (cache.pending) return cache.pending;
  let config: ReturnType<typeof getDatabaseConfig>;
  try { config = getDatabaseConfig(); }
  catch (error) {
    logDiagnostic("persistence.configuration_invalid", error, { component: "mongodb" });
    throw error;
  }
  const target = describeMongoTarget(config.uri, config.dbName);
  // https://mongoosejs.com/docs/connections.html#serverSelectionTimeoutMS
  cache.pending = mongoose.connect(config.uri, {
    dbName: config.dbName,
    bufferCommands: false,
    serverSelectionTimeoutMS: 5000,
  }).then(
    (connection) => { cache.pending = null; logDiagnostic("persistence.connection_ready", undefined, { component: "mongodb", ...target }); return connection; },
    (error) => {
      cache.pending = null;
      logDiagnostic("persistence.connection_failed", error, { component: "mongodb", ...target, timeoutMs: 5000 });
      throw new DatabaseConnectionError();
    },
  );
  return cache.pending;
}
