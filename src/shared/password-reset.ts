export function isResetToken(token: unknown): token is string {
  return typeof token === "string" && token.length === 89 && /^[a-f0-9]{24}\.[a-f0-9]{64}$/.test(token);
}
