export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72;

export function newPasswordError(password: string): string | null {
  if (Array.from(password).length < PASSWORD_MIN_LENGTH) {
    return `La contraseña debe contener al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return `La contraseña debe ocupar como máximo ${PASSWORD_MAX_BYTES} bytes UTF-8.`;
  }
  return null;
}
