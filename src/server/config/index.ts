import "server-only";
import { mongo } from "mongoose";
import { emailSchema } from "@/lib/validations";

type Environment = Record<string, string | undefined>;

function invalid(name: string): never {
  throw new Error(`Invalid or missing ${name}`);
}

export function getDatabaseConfig(env: Environment = process.env) {
  const uri = env.MONGODB_URI;
  if (!uri) invalid("MONGODB_URI");
  try {
    // Construction parses options only. DNS and sockets require connect().
    // https://www.mongodb.com/docs/drivers/node/current/connect/mongoclient/
    new mongo.MongoClient(uri);
  } catch {
    invalid("MONGODB_URI");
  }
  const dbName = env.MONGODB_DB;
  if (!dbName || !/^[a-zA-Z0-9_-]{1,63}$/.test(dbName)) invalid("MONGODB_DB");
  return { uri, dbName };
}

export function getAuthConfig(env: Environment = process.env) {
  // Keep accepting the legacy Vercel variable while deployments migrate to
  // the AUTH_SECRET name used by this application.
  const secret = env.AUTH_SECRET || env.NEXTAUTH_SECRET;
  if (!secret || secret.trim().length < 32) invalid("AUTH_SECRET");
  return { secret };
}

export function getPasswordResetMailConfig(env: Environment = process.env) {
  const {
    AUTH_URL, PASSWORD_RESET_FROM, PASSWORD_RESET_SMTP_HOST,
    PASSWORD_RESET_SMTP_PORT, PASSWORD_RESET_SMTP_USER, PASSWORD_RESET_SMTP_PASSWORD,
    PASSWORD_RESET_FROM_NAME, PASSWORD_RESET_REPLY_TO,
  } = env;
  if (![PASSWORD_RESET_FROM, PASSWORD_RESET_SMTP_HOST, PASSWORD_RESET_SMTP_PORT,
    PASSWORD_RESET_SMTP_USER, PASSWORD_RESET_SMTP_PASSWORD].some(Boolean)) return null;

  const sender = emailSchema.safeParse(PASSWORD_RESET_FROM);
  if (!sender.success) invalid("PASSWORD_RESET_FROM");
  const fromName = PASSWORD_RESET_FROM_NAME?.trim() || "WhatMeal";
  if (fromName.length > 100 || /[\r\n]/.test(PASSWORD_RESET_FROM_NAME ?? "")) invalid("PASSWORD_RESET_FROM_NAME");
  const replyTo = emailSchema.safeParse(PASSWORD_RESET_REPLY_TO || sender.data);
  if (!replyTo.success) invalid("PASSWORD_RESET_REPLY_TO");
  const host = PASSWORD_RESET_SMTP_HOST;
  if (!host || !/^[a-z\d][a-z\d.-]*$/i.test(host)) invalid("PASSWORD_RESET_SMTP_HOST");
  const port = Number(PASSWORD_RESET_SMTP_PORT || "587");
  if (PASSWORD_RESET_SMTP_PORT && !/^\d+$/.test(PASSWORD_RESET_SMTP_PORT)) invalid("PASSWORD_RESET_SMTP_PORT");
  if (!Number.isInteger(port) || port < 1 || port > 65535) invalid("PASSWORD_RESET_SMTP_PORT");
  if (PASSWORD_RESET_SMTP_USER && !PASSWORD_RESET_SMTP_PASSWORD) invalid("PASSWORD_RESET_SMTP_PASSWORD");
  if (PASSWORD_RESET_SMTP_PASSWORD && !PASSWORD_RESET_SMTP_USER) invalid("PASSWORD_RESET_SMTP_USER");

  const url = URL.parse(AUTH_URL ?? "");
  if (!url || url.protocol !== "https:" || url.username || url.password || url.href !== `${url.origin}/`) invalid("AUTH_URL");

  return {
    origin: url.origin, from: sender.data, fromName, replyTo: replyTo.data, host, port, secure: port === 465,
    auth: PASSWORD_RESET_SMTP_USER && PASSWORD_RESET_SMTP_PASSWORD
      ? { user: PASSWORD_RESET_SMTP_USER, pass: PASSWORD_RESET_SMTP_PASSWORD }
      : undefined,
  };
}
