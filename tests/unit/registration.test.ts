import { expect, it } from "vitest";
import { newPasswordSchema, registerSchema, updateUserSchema } from "@/lib/validations";

it("normalizes identity, preserves password whitespace and rejects privilege or unknown fields", () => {
  const input = { email: " A@EXAMPLE.COM ", password: " 1234567890 ", name: " Ana " };
  expect(registerSchema.parse(input)).toEqual({ email: "a@example.com", password: input.password, name: "Ana" });
  for (const extra of [{ role: "user" }, { role: "admin" }, { fcmToken: "private" }]) {
    expect(registerSchema.safeParse({ ...input, ...extra }).success).toBe(false);
  }
});

it("enforces character and UTF-8 byte limits and trimmed names", () => {
  for (const password of ["short", "😀".repeat(6), "é".repeat(37)]) {
    expect(registerSchema.safeParse({ email: "a@example.com", password }).success).toBe(false);
  }
  expect(registerSchema.safeParse({ email: "a@example.com", password: "é".repeat(36) }).success).toBe(true);
  for (const name of [" ", "a".repeat(101), null]) {
    expect(registerSchema.safeParse({ email: "a@example.com", password: "a".repeat(12), name }).success).toBe(false);
  }
});

it("accepts eight characters consistently for registration, profile changes and recovery", () => {
  for (const password of ["Eight888", "🌱".repeat(8), "x".repeat(72), "🌱".repeat(18)]) {
    expect(newPasswordSchema.safeParse(password).success).toBe(true);
    expect(registerSchema.safeParse({ email: "a@example.com", password }).success).toBe(true);
    expect(updateUserSchema.safeParse({ password }).success).toBe(true);
  }
  for (const password of ["Seven77", "🌱".repeat(7), "x".repeat(73), "🌱".repeat(19)]) {
    expect(newPasswordSchema.safeParse(password).success).toBe(false);
    expect(registerSchema.safeParse({ email: "a@example.com", password }).success).toBe(false);
    expect(updateUserSchema.safeParse({ password }).success).toBe(false);
  }
});
