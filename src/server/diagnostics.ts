import "server-only";
import { randomUUID } from "node:crypto";

type DiagnosticContext = Record<string, unknown>;

const REDACTED = "[REDACTED]";

function redact(text: string) {
  return text
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi, "mongodb://[REDACTED]")
    .replace(/((?:password|passwd|pwd|secret|token|authorization|cookie)\s*[:=]\s*)[^\s,;]+/gi, `$1${REDACTED}`);
}

export function diagnosticError(error: unknown) {
  if (error instanceof Error) {
    const record = error as Error & { code?: string | number; codeName?: string };
    return {
      name: record.name,
      code: typeof record.code === "string" || typeof record.code === "number" ? record.code : undefined,
      codeName: record.codeName,
      message: redact(record.message),
      stack: record.stack ? redact(record.stack.split("\n").slice(0, 12).join("\n")) : undefined,
    };
  }

  return { name: "UnknownError", message: redact(String(error)) };
}

export function diagnosticRequestContext(request?: Request): DiagnosticContext {
  if (!request) return { requestId: randomUUID() };

  let path: string | undefined;
  try { path = new URL(request.url).pathname; } catch { path = undefined; }

  return {
    requestId: request.headers.get("x-vercel-id") || request.headers.get("x-request-id") || randomUUID(),
    method: request.method,
    path,
  };
}

export function describeMongoTarget(uri: string, dbName: string) {
  try {
    const parsed = new URL(uri);
    return {
      scheme: parsed.protocol.replace(":", ""),
      host: parsed.hostname,
      port: parsed.port || undefined,
      database: dbName,
      usernamePresent: Boolean(parsed.username),
    };
  } catch {
    return { scheme: "invalid", database: dbName, usernamePresent: false };
  }
}

export function logDiagnostic(event: string, error?: unknown, context: DiagnosticContext = {}) {
  const entry = {
    event,
    timestamp: new Date().toISOString(),
    ...context,
    ...(error === undefined ? {} : { error: diagnosticError(error) }),
  };

  try { console.error(JSON.stringify(entry)); }
  catch { console.error(JSON.stringify({ event, timestamp: entry.timestamp, loggingFailure: true })); }
}
