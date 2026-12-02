import "server-only";
import mongoose from "mongoose";
import { DatabaseConfigError, getDatabaseConfig } from "@/server/config";
import { reportPersistenceFailure } from "./diagnostics";

type Cache = { pending: Promise<typeof mongoose> | null };
const mongoGlobal = globalThis as typeof globalThis & { whatMealMongo?: Cache };
const cache = mongoGlobal.whatMealMongo ??= { pending: null };

export class DatabaseConnectionError extends Error {
  constructor() {
    super("MongoDB connection failed");
    this.name = "DatabaseConnectionError";
  }
}

export function reportPersistenceOperationFailure(error: unknown) {
  if (error instanceof DatabaseConnectionError || error instanceof DatabaseConfigError) return;
  reportPersistenceFailure(error);
}

export function dbConnect(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose);
  if (cache.pending) return cache.pending;
  let config: ReturnType<typeof getDatabaseConfig>;
  try {
    config = getDatabaseConfig();
  } catch (error) {
    reportPersistenceFailure(error);
    throw error;
  }
  // https://mongoosejs.com/docs/connections.html#serverSelectionTimeoutMS
  cache.pending = mongoose.connect(config.uri, {
    dbName: config.dbName,
    bufferCommands: false,
    serverSelectionTimeoutMS: 5000,
  }).then(
    (connection) => { cache.pending = null; return connection; },
    (error: unknown) => {
      cache.pending = null;
      reportPersistenceFailure(error);
      throw new DatabaseConnectionError();
    },
  );
  return cache.pending;
}
