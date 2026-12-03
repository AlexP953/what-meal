import "server-only";
import { mongo } from "mongoose";
import { emailSchema } from "@/lib/validations";

type Environment = Record<string, string | undefined>;

export class ConfigurationError extends Error {
  constructor(
    readonly variable: "MONGODB_URI" | "MONGODB_DB" | "AUTH_SECRET" | "AUTH_URL" | "NEXTAUTH_URL",
    readonly problem: "missing" | "invalid",
  ) {
    super(`Invalid or missing ${variable}`);
    this.name = "ConfigurationError";
  }
}

function invalid(name: string): never {
  throw new Error(`Invalid or missing ${name}`);
}

export function getDatabaseConfig(env: Environment = process.env) {
  const uri = env.MONGODB_URI;
  if (!uri) throw new ConfigurationError("MONGODB_URI", "missing");
  try {
    // Construction parses options only. DNS and sockets require connect().
    // https://www.mongodb.com/docs/drivers/node/current/connect/mongoclient/
    new mongo.MongoClient(uri);
  } catch {
    throw new ConfigurationError("MONGODB_URI", "invalid");
  }
  const dbName = env.MONGODB_DB;
  if (!dbName) throw new ConfigurationError("MONGODB_DB", "missing");
  if (!/^[a-zA-Z0-9_-]{1,63}$/.test(dbName)) throw new ConfigurationError("MONGODB_DB", "invalid");
  return { uri, dbName };
}

export function getAuthConfig(env: Environment = process.env) {
  // Keep accepting the legacy Vercel variable while deployments migrate to
  // the AUTH_SECRET name used by this application.
  const secret = env.AUTH_SECRET || env.NEXTAUTH_SECRET;
  if (!secret) throw new ConfigurationError("AUTH_SECRET", "missing");
  if (secret.trim().length < 32) throw new ConfigurationError("AUTH_SECRET", "invalid");
  return { secret };
}

export function getPasswordResetMailConfig(env: Environment = process.env) {
  const {
    AUTH_URL, PASSWORD_RESET_FROM, PASSWORD_RESET_SMTP_HOST,
    PASSWORD_RESET_SMTP_PORT, PASSWORD_RESET_SMTP_USER, PASSWORD_RESET_SMTP_PASSWORD,
  } = env;
  if (![PASSWORD_RESET_FROM, PASSWORD_RESET_SMTP_HOST, PASSWORD_RESET_SMTP_PORT,
    PASSWORD_RESET_SMTP_USER, PASSWORD_RESET_SMTP_PASSWORD].some(Boolean)) return null;

  const sender = emailSchema.safeParse(PASSWORD_RESET_FROM);
  if (!sender.success) invalid("PASSWORD_RESET_FROM");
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
    origin: url.origin, from: sender.data, host, port, secure: port === 465,
    auth: PASSWORD_RESET_SMTP_USER && PASSWORD_RESET_SMTP_PASSWORD
      ? { user: PASSWORD_RESET_SMTP_USER, pass: PASSWORD_RESET_SMTP_PASSWORD }
      : undefined,
  };
}
