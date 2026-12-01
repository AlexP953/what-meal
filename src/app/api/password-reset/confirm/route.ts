import bcrypt from "bcryptjs";
import { newPasswordSchema } from "@/lib/validations";
import { apiError, dataError, readJson } from "@/server/http-errors";
import { findResetChallenge, redeemResetToken } from "@/server/password-reset-store";
import { checkMutationOrigin } from "@/server/request-origin";

function invalidToken() {
  return apiError(400, "INVALID_RESET_TOKEN", "El enlace no es válido o ha caducado. Solicita otro.");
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
    if (await bcrypt.compare(password.data, challenge.passwordHash)) {
      return apiError(400, "INVALID_INPUT", "Elige una contraseña distinta de la actual.");
    }

    const passwordHash = await bcrypt.hash(password.data, 12);
    if (!await redeemResetToken(challenge, passwordHash)) return invalidToken();
    return Response.json({ message: "Contraseña actualizada." });
  } catch (error) {
    return dataError(error);
  }
}
