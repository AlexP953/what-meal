import "server-only";
import mongoose, { mongo } from "mongoose";
import { DatabaseConfigError } from "@/server/config";

const driverMessages = new Map([
  ["MongoServerError", "MongoDB rejected the request"],
  ["MongoParseError", "MongoDB could not parse the connection options"],
  ["MongoNetworkError", "MongoDB network connection failed"],
  ["MongoNetworkTimeoutError", "MongoDB network connection timed out"],
  ["MongoServerSelectionError", "MongoDB server selection failed"],
  ["MongooseServerSelectionError", "MongoDB server selection failed"],
  ["MongoTopologyClosedError", "MongoDB connection topology closed"],
]);

const systemMessages = new Map([
  ["ENOTFOUND", "MongoDB DNS lookup failed"],
  ["ENODATA", "MongoDB DNS lookup returned no records"],
  ["EAI_AGAIN", "MongoDB DNS lookup temporarily failed"],
  ["ECONNREFUSED", "MongoDB connection was refused"],
  ["ECONNRESET", "MongoDB connection was reset"],
  ["ETIMEDOUT", "MongoDB connection timed out"],
]);

function diagnosticCode(error: unknown) {
  if (!(error instanceof Error) || !("code" in error)) return null;
  const code = error.code;
  if (typeof code === "string" && systemMessages.has(code)) return code;
  if ((error instanceof mongo.MongoError || error instanceof mongoose.Error.MongooseServerSelectionError)
    && typeof code === "number" && Number.isSafeInteger(code)) return code;
  return null;
}

export function reportPersistenceFailure(error: unknown) {
  // Driver messages and nested errors can contain credentials or user data.
  if (error instanceof DatabaseConfigError) {
    console.error({ name: "DatabaseConfigError", code: error.variable, message: `${error.variable} is ${error.reason}` });
    return;
  }

  const name = error instanceof Error && driverMessages.has(error.name) ? error.name : "Error";
  const code = diagnosticCode(error) ?? (error instanceof mongo.MongoNetworkError ? diagnosticCode(error.cause) : null);
  let message = driverMessages.get(name) ?? "Unexpected error in persistence path";
  if (typeof code === "string") message = systemMessages.get(code) ?? message;
  if (code === 13) message = "MongoDB operation is unauthorized";
  if (code === 18 || (code === 8000 && error instanceof Error && /\bbad auth\b|\bauthentication failed\b/i.test(error.message))) {
    message = "MongoDB authentication failed";
  }
  console.error({ name, code, message });
}
