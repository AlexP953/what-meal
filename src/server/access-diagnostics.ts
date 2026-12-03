import "server-only";
import mongoose, { mongo } from "mongoose";
import { ConfigurationError } from "@/server/config";

type Diagnostic = { name: string; code: number | string | null; message: string };

function describeAccessError(error: unknown, fallback: Diagnostic): Diagnostic {
  if (error instanceof ConfigurationError) {
    return {
      name: "ConfigurationError",
      code: `${error.variable}_${error.problem.toUpperCase()}`,
      message: `${error.variable} is ${error.problem}`,
    };
  }
  const selection = error instanceof mongoose.Error.MongooseServerSelectionError
    ? "MongooseServerSelectionError"
    : error instanceof mongo.MongoServerSelectionError ? "MongoServerSelectionError" : null;
  // Mongoose preserves the driver's topology description as reason.
  const failure = selection ? (error as mongo.MongoServerSelectionError).reason?.error ?? error : error;
  const rawCode = (failure as { code?: unknown } | null)?.code;
  const code = typeof rawCode === "number" && Number.isSafeInteger(rawCode) ? rawCode : null;

  // Keep log text independent of driver messages and metadata that can contain credentials.
  if (failure instanceof mongo.MongoServerError) {
    if (code === 18 || (code === 8000 && /bad auth|authentication failed/i.test(failure.message))) {
      return { name: "MongoServerError", code, message: "MongoDB authentication failed" };
    }
    if (code === 13) {
      return { name: "MongoServerError", code, message: "MongoDB operation is not authorized" };
    }
    return { name: "MongoServerError", code, message: "MongoDB rejected the operation" };
  }
  const networkError = failure instanceof mongo.MongoNetworkError ? failure : null;
  const dnsError = networkError?.cause ?? failure;
  if (dnsError instanceof Error) {
    const dnsCode = (dnsError as NodeJS.ErrnoException).code;
    if (dnsCode === "ENOTFOUND" || dnsCode === "ENODATA" || dnsCode === "EAI_AGAIN") {
      return { name: "Error", code: dnsCode, message: "MongoDB DNS resolution failed" };
    }
  }
  if (networkError) return { name: "MongoNetworkError", code, message: "MongoDB network connection failed" };
  if (selection) return { name: selection, code, message: "MongoDB server selection failed" };
  return fallback;
}

export class DatabaseConnectionError extends Error {
  readonly diagnostic: Diagnostic;

  constructor(error?: unknown) {
    super("MongoDB connection failed");
    this.name = "DatabaseConnectionError";
    this.diagnostic = describeAccessError(error, { name: this.name, code: null, message: this.message });
  }
}

export function logAccessError(error: unknown) {
  console.error(error instanceof DatabaseConnectionError
    ? error.diagnostic
    : describeAccessError(error, { name: "Error", code: null, message: "Account access failed" }));
}
