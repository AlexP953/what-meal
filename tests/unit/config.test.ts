import { describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import dns from "node:dns";
import { getDatabaseConfig, getAuthConfig, getPasswordResetMailConfig } from "@/server/config";

describe("private configuration", () => {
  it.each([
    "mongodb:///", "mongodb://:27017", "mongodb://localhost:invalid",
    "mongodb://localhost:70000", "mongodb://sensitive:credential@/",
    "mongodb+srv://localhost:27017", "mongodb+srv://one.example,two.example",
    "mongodb://user:unescaped@password@host", "mongodb://localhost/?tls=invalid",
  ])("rejects malformed MongoDB syntax without revealing input: %s", (uri) => {
    expect(() => getDatabaseConfig({ MONGODB_URI: uri, MONGODB_DB: "local" }))
      .toThrow(/^Invalid or missing MONGODB_URI$/);
  });
  it("accepts driver URI formats without connecting or resolving DNS", () => {
    const connect = vi.spyOn(mongoose.mongo.MongoClient.prototype, "connect");
    const resolve = vi.spyOn(dns.promises, "resolveSrv");
    try {
      for (const uri of [
        "mongodb://127.0.0.1:27017", "mongodb://[::1]:27017",
        "mongodb://user:p%40ss%3Aword@localhost:27017/?authSource=admin",
        "mongodb://one.example:27017,two.example:27018/?replicaSet=local",
        "mongodb+srv://user:p%40ss@cluster.example.test/?retryWrites=true",
      ]) {
        expect(getDatabaseConfig({ MONGODB_URI: uri, MONGODB_DB: "local" }).uri).toBe(uri);
      }
      expect(connect).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
    } finally { vi.restoreAllMocks(); }
  });
  it("validates components independently", () => {
    expect(getDatabaseConfig({ MONGODB_URI: "mongodb://127.0.0.1:27017", MONGODB_DB: "whatmeal" })).toEqual({ uri: "mongodb://127.0.0.1:27017", dbName: "whatmeal" });
    expect(getAuthConfig({ AUTH_SECRET: "a".repeat(48) })).toEqual({ secret: "a".repeat(48) });
    expect(getAuthConfig({ NEXTAUTH_SECRET: "legacy-secret-value-32-characters" })).toEqual({ secret: "legacy-secret-value-32-characters" });
  });
  it.each([
    [{}, "MONGODB_URI"],
    [{ MONGODB_URI: "https://sensitive:credential@host", MONGODB_DB: "local" }, "MONGODB_URI"],
    [{ MONGODB_URI: "mongodb://localhost:27017" }, "MONGODB_DB"],
    [{ MONGODB_URI: "mongodb://localhost:27017", MONGODB_DB: "private/invalid" }, "MONGODB_DB"],
  ])("reports the invalid database variable without its value", (env, name) => {
    expect(() => getDatabaseConfig(env)).toThrow(`Invalid or missing ${name}`);
    try { getDatabaseConfig(env); } catch (error) {
      expect(String(error)).not.toMatch(/sensitive|credential|private\/invalid/);
    }
  });
  it.each([undefined, "", "private-short-secret"])("rejects missing and short auth secrets", (secret) => {
    expect(() => getAuthConfig({ AUTH_SECRET: secret })).toThrow("Invalid or missing AUTH_SECRET");
    try { getAuthConfig({ AUTH_SECRET: secret }); } catch (error) {
      expect(String(error)).not.toContain("private-short-secret");
    }
  });
});

describe("password reset mail configuration", () => {
  const mail = { AUTH_URL: "https://whatmeal.example/", PASSWORD_RESET_FROM: "sender@example.com", PASSWORD_RESET_SMTP_HOST: "smtp.example.com" };

  it("disables sending when no mail variables have values", () => {
    expect(getPasswordResetMailConfig({ AUTH_URL: "http://localhost:3000", PASSWORD_RESET_FROM: "" })).toBeNull();
    expect(getPasswordResetMailConfig({ PASSWORD_RESET_FROM_NAME: "WhatMeal" })).toBeNull();
  });

  it("configures the display name and reply address without accepting injected headers", () => {
    expect(getPasswordResetMailConfig(mail)).toMatchObject({ fromName: "WhatMeal", replyTo: "sender@example.com" });
    expect(getPasswordResetMailConfig({ ...mail, PASSWORD_RESET_FROM_NAME: " WhatMeal Soporte ", PASSWORD_RESET_REPLY_TO: " SUPPORT@example.com " }))
      .toMatchObject({ fromName: "WhatMeal Soporte", replyTo: "support@example.com" });
    for (const PASSWORD_RESET_FROM_NAME of ["Name\r\nBcc: other@example.com", "x".repeat(101)]) {
      expect(() => getPasswordResetMailConfig({ ...mail, PASSWORD_RESET_FROM_NAME })).toThrow("Invalid or missing PASSWORD_RESET_FROM_NAME");
    }
    expect(() => getPasswordResetMailConfig({ ...mail, PASSWORD_RESET_REPLY_TO: "bad@example.com,other@example.com" }))
      .toThrow("Invalid or missing PASSWORD_RESET_REPLY_TO");
  });

  it("requires a configured HTTPS origin, sender, host, port and paired credentials", () => {
    expect(() => getPasswordResetMailConfig({ PASSWORD_RESET_SMTP_HOST: "smtp.example.com" })).toThrow("Invalid or missing PASSWORD_RESET_FROM");
    for (const AUTH_URL of [undefined, "http://whatmeal.example", "https://user:pass@whatmeal.example", "https://whatmeal.example/path"]) {
      expect(() => getPasswordResetMailConfig({ ...mail, AUTH_URL })).toThrow(/^Invalid or missing AUTH_URL$/);
    }
    expect(() => getPasswordResetMailConfig({ ...mail, PASSWORD_RESET_FROM: "person@example.com,bcc@example.com" })).toThrow("Invalid or missing PASSWORD_RESET_FROM");
    expect(() => getPasswordResetMailConfig({ ...mail, PASSWORD_RESET_SMTP_PORT: "65536" })).toThrow("Invalid or missing PASSWORD_RESET_SMTP_PORT");
    expect(() => getPasswordResetMailConfig({ ...mail, PASSWORD_RESET_SMTP_USER: "sender" })).toThrow("Invalid or missing PASSWORD_RESET_SMTP_PASSWORD");
    expect(getPasswordResetMailConfig(mail)).toMatchObject({ port: 587, secure: false, origin: "https://whatmeal.example" });
    expect(getPasswordResetMailConfig({ ...mail, PASSWORD_RESET_SMTP_PORT: "465" })).toMatchObject({ port: 465, secure: true });
  });
});
