import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { newPasswordSchema } from "@/lib/validations";
import { apiError, dataError, readJson } from "@/server/http-errors";
import { findResetChallenge, redeemResetToken, releaseResetWork, reserveResetWork, RESET_WORK_LEASE_MS } from "@/server/password-reset-store";
import { checkMutationOrigin } from "@/server/request-origin";
import { diagnosticRequestContext, logDiagnostic } from "@/server/diagnostics";

function invalidToken() {
  return apiError(400, "INVALID_RESET_TOKEN", "El enlace no es válido o ha caducado. Solicita otro.");
}

function busy() {
  return apiError(429, "RATE_LIMITED", "Ya hay un cambio en curso. Espera un momento y vuelve a intentarlo.", { "Retry-After": "1" });
}

export async function POST(request: Request) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;

  const body = await readJson(request) as { token?: unknown; password?: unknown } | null | undefined;
  try {
    const challenge = await findResetChallenge(body?.token);
    if (!challenge) return invalidToken();

    const password = newPasswordSchema.safeParse(body?.password);
    if (!password.success) return apiError(400, "INVALID_INPUT", password.error.issues[0].message);
    const workId = randomUUID();
    const deadline = performance.now() + RESET_WORK_LEASE_MS;
    // A failed acknowledgment can leave a reservation behind. Release only this request's ID.
    let release = true;
    try {
      const reservation = await reserveResetWork(challenge, workId);
      release = reservation === "reserved";
      if (reservation === "invalid") return invalidToken();
      if (reservation === "busy") return busy();
      if (performance.now() >= deadline) return busy();
      if (await bcrypt.compare(password.data, challenge.passwordHash)) {
        return apiError(400, "INVALID_INPUT", "Elige una contraseña distinta de la actual.");
      }
      if (performance.now() >= deadline) return busy();

      const passwordHash = await bcrypt.hash(password.data, 12);
      if (!await redeemResetToken(challenge, passwordHash, workId)) {
        return (await findResetChallenge(body?.token)) ? busy() : invalidToken();
      }
      release = false;
      return Response.json({ message: "Contraseña actualizada." });
    } finally {
      if (release) {
        await releaseResetWork(challenge, workId).catch((error) => logDiagnostic("password_reset.release_work_failed", error, diagnosticRequestContext(request)));
      }
    }
  } catch (error) {
    logDiagnostic("password_reset.confirm_failed", error, { operation: "confirm", ...diagnosticRequestContext(request) });
    return dataError(error);
  }
}
