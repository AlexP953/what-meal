import "server-only";
import { apiError } from "@/server/http-errors";
import { logAccessError } from "@/server/access-diagnostics";
import { ConfigurationError } from "@/server/config";

export function applicationOrigin(request?: Request): string {
  const configured = process.env.AUTH_URL;
  if (!request && !configured) throw new ConfigurationError("AUTH_URL", "missing");
  // Next.js derives request.url's protocol from forwarded headers. Only AUTH_URL
  // establishes HTTPS authority. Without it, support direct HTTP via Host.
  const authority = request?.headers.get("host") || (request ? new URL(request.url).host : "localhost");
  const expected = URL.parse(configured || `http://${authority}`);
  if (!expected || !["http:", "https:"].includes(expected.protocol) || expected.username || expected.password) {
    if (configured) throw new ConfigurationError("AUTH_URL", "invalid");
    throw new Error("Invalid origin");
  }
  if (!configured && (expected.pathname !== "/" || expected.search || expected.hash)) throw new Error("Invalid origin");
  return expected.origin;
}

export function checkMutationOrigin(request: Request) {
  let origin: string;
  try { origin = applicationOrigin(request); }
  catch (error) {
    if (error instanceof ConfigurationError) logAccessError(error);
    return apiError(403, "FORBIDDEN_ORIGIN", "Origen no permitido");
  }
  const supplied = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((supplied !== null && supplied !== origin) || (site !== null && site !== "same-origin" && site !== "none")) {
    return apiError(403, "FORBIDDEN_ORIGIN", "Origen no permitido");
  }
}
