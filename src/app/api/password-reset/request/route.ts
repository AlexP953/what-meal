import { after } from "next/server";
import { z } from "zod";
import { emailSchema } from "@/lib/validations";
import { reserveAccess } from "@/server/access-limits";
import { getPasswordResetMailConfig } from "@/server/config";
import { apiError, dataError, readJson } from "@/server/http-errors";
import { sendPasswordResetEmail } from "@/server/password-reset-mail";
import { findResetAccount, issueResetToken } from "@/server/password-reset-store";
import { checkMutationOrigin } from "@/server/request-origin";
import { logDiagnostic } from "@/server/diagnostics";

const requestSchema = z.strictObject({ email: emailSchema });

async function deliverReset(email: string) {
  try {
    const config = getPasswordResetMailConfig();
    if (!config) return;
    const account = await findResetAccount(email);
    if (!account) return;
    const token = await issueResetToken(account);
    if (token) await sendPasswordResetEmail(config, account.email, token);
  } catch (error) {
    logDiagnostic("password_reset.delivery_failed", error, { operation: "deliver" });
  }
}

export async function POST(request: Request) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;

  const input = requestSchema.safeParse(await readJson(request));
  if (!input.success) return apiError(400, "INVALID_INPUT", "Introduce un correo electrónico válido.");
  const { email } = input.data;

  try {
    const reservation = await reserveAccess("password-reset", email);
    if (!reservation.allowed) {
      return apiError(429, "RATE_LIMITED", "Demasiadas solicitudes. Espera antes de volver a intentarlo.", {
        "Retry-After": String(reservation.retryAfter),
      });
    }

    after(() => deliverReset(email));
    return Response.json({
      message: "Si existe una cuenta con ese correo, recibirás un enlace para cambiar tu contraseña.",
    }, { status: 202 });
  } catch (error) {
    logDiagnostic("password_reset.request_failed", error, { operation: "request", method: request.method, path: "/api/password-reset/request" });
    return dataError(error);
  }
}
