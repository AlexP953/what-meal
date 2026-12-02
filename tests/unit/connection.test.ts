import { afterEach, beforeEach, expect, it, vi } from "vitest";
import mongoose from "mongoose";

const mongoGlobal = globalThis as typeof globalThis & {
  whatMealMongo?: { pending: Promise<typeof mongoose> | null };
};
let previousCache: typeof mongoGlobal.whatMealMongo;

beforeEach(() => {
  previousCache = mongoGlobal.whatMealMongo;
  delete mongoGlobal.whatMealMongo;
  vi.resetModules();
  vi.stubEnv("MONGODB_URI", "mongodb://127.0.0.1:27017");
  vi.stubEnv("MONGODB_DB", "whatmeal_test_unit");
});

afterEach(() => {
  if (previousCache === undefined) delete mongoGlobal.whatMealMongo;
  else mongoGlobal.whatMealMongo = previousCache;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("shares the exact pending promise and one attempt across module reloads", async () => {
  const attempt = Promise.withResolvers<typeof mongoose>();
  const connect = vi.spyOn(mongoose, "connect").mockReturnValue(attempt.promise);
  const { dbConnect } = await import("@/server/persistence/connection");
  const first = dbConnect();
  expect(dbConnect()).toBe(first);
  vi.resetModules();
  const reloaded = await import("@/server/persistence/connection");
  expect(reloaded.dbConnect()).toBe(first);
  expect(connect).toHaveBeenCalledExactlyOnceWith("mongodb://127.0.0.1:27017", {
    dbName: "whatmeal_test_unit", bufferCommands: false, serverSelectionTimeoutMS: 5000,
  });
  attempt.resolve(mongoose);
  await expect(first).resolves.toBe(mongoose);
  expect(mongoGlobal.whatMealMongo?.pending).toBeNull();
});

it("clears a rejected attempt and retries with current configuration", async () => {
  const attempt = Promise.withResolvers<typeof mongoose>();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const connect = vi.spyOn(mongoose, "connect").mockReturnValueOnce(attempt.promise)
    .mockResolvedValueOnce(mongoose);
  const { dbConnect } = await import("@/server/persistence/connection");
  const first = dbConnect();
  const rejection = expect(first).rejects.toThrow(/^MongoDB connection failed$/);
  attempt.reject(Object.assign(new Error("private connection details"), {
    name: "private-user", code: "private-password",
  }));
  await rejection;
  expect(log).toHaveBeenCalledExactlyOnceWith({
    name: "Error", code: null, message: "Unexpected error in persistence path",
  });
  expect(mongoGlobal.whatMealMongo?.pending).toBeNull();
  vi.stubEnv("MONGODB_URI", "mongodb://localhost:27018");
  vi.stubEnv("MONGODB_DB", "whatmeal_test_retry");
  const second = dbConnect();
  expect(second).not.toBe(first);
  await expect(second).resolves.toBe(mongoose);
  expect(connect).toHaveBeenCalledTimes(2);
  expect(connect).toHaveBeenLastCalledWith("mongodb://localhost:27018", expect.objectContaining({
    dbName: "whatmeal_test_retry",
  }));
});

it("keeps an authentication code copied into a Mongoose selection error", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = Object.assign(
    new mongoose.Error.MongooseServerSelectionError("bad auth at mongodb+srv://private-host"),
    { code: 8000 },
  );
  vi.spyOn(mongoose, "connect").mockRejectedValue(error);
  const { dbConnect } = await import("@/server/persistence/connection");

  await expect(dbConnect()).rejects.toThrow(/^MongoDB connection failed$/);
  expect(log).toHaveBeenCalledExactlyOnceWith({
    name: "MongooseServerSelectionError", code: 8000, message: "MongoDB authentication failed",
  });
});

it("logs an Atlas authentication failure once without raw driver details", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = new mongoose.mongo.MongoServerError({
    code: 8000, message: "bad auth for private-user with private-password at mongodb+srv://private-host",
  });
  vi.spyOn(mongoose, "connect").mockRejectedValue(error);
  const { dbConnect } = await import("@/server/persistence/connection");

  await Promise.all([
    expect(dbConnect()).rejects.toThrow(/^MongoDB connection failed$/),
    expect(dbConnect()).rejects.toThrow(/^MongoDB connection failed$/),
  ]);
  expect(log).toHaveBeenCalledExactlyOnceWith({
    name: "MongoServerError", code: 8000, message: "MongoDB authentication failed",
  });
});

it.each([
  ["MONGODB_URI", "", "is missing"],
  ["MONGODB_URI", "private-connection-details", "is invalid"],
  ["MONGODB_DB", "", "is missing"],
  ["MONGODB_DB", "invalid private database", "is invalid"],
])("logs safe configuration details for %s when its value is %j", async (variable, value, reason) => {
  vi.stubEnv(variable, value);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const connect = vi.spyOn(mongoose, "connect");
  const { dbConnect } = await import("@/server/persistence/connection");

  expect(() => dbConnect()).toThrow(`Invalid or missing ${variable}`);
  expect(connect).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledExactlyOnceWith({
    name: "DatabaseConfigError", code: variable, message: `${variable} ${reason}`,
  });
});

it("reuses an established connection without another attempt", async () => {
  vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(1);
  const connect = vi.spyOn(mongoose, "connect");
  const { dbConnect } = await import("@/server/persistence/connection");
  await expect(dbConnect()).resolves.toBe(mongoose);
  expect(connect).not.toHaveBeenCalled();
});
