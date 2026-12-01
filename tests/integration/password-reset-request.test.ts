import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { isolatedTestApp } from "../helpers/app";
import { isolatedDatabase } from "../helpers/database";
import { resetLink, smtpReceiver, type CapturedEmail } from "../helpers/smtp";
import { prepareDatabase } from "@/server/persistence/prepare";
import { User } from "@/server/persistence/user";
import { findResetChallenge } from "@/server/password-reset-store";

const origin = "https://whatmeal.example";
const messages: CapturedEmail[] = [];
const firstDelivery = Promise.withResolvers<void>();
const database = isolatedDatabase();
const workspace = isolatedTestApp();
let receiver: Awaited<ReturnType<typeof smtpReceiver>>;
let app: Awaited<ReturnType<typeof workspace.start>>;

beforeAll(async () => {
  database.configure();
  await prepareDatabase();
  receiver = await smtpReceiver(async message => {
    messages.push(message);
    if (messages.length === 1) await firstDelivery.promise;
    if (messages.length === 2) throw new Error("SMTP simulated rejection");
  });
  app = await workspace.start("dev", {
    AUTH_URL: origin,
    PASSWORD_RESET_FROM: "sender@example.com",
    PASSWORD_RESET_SMTP_HOST: "127.0.0.1",
    PASSWORD_RESET_SMTP_PORT: String(receiver.port),
    PASSWORD_RESET_SMTP_USER: "",
    PASSWORD_RESET_SMTP_PASSWORD: "",
    NODE_EXTRA_CA_CERTS: receiver.certificatePath,
  });
}, 120_000);

afterAll(async () => {
  firstDelivery.resolve();
  try { await workspace.cleanup(); }
  finally {
    try { await receiver?.close(); }
    finally { await database.cleanup(); }
  }
});

function request(email: unknown, suppliedOrigin = origin) {
  return fetch(`${app.baseUrl}/api/password-reset/request`, {
    method: "POST",
    headers: {
      "content-type": "application/json", origin: suppliedOrigin,
      "x-forwarded-host": "foreign.example", "x-forwarded-proto": "https",
    },
    body: JSON.stringify({ email }),
    signal: AbortSignal.timeout(6_000),
  });
}

it("validates the origin and email before accepting the mutation", async () => {
  expect((await request("valid@example.com", "https://foreign.example")).status).toBe(403);
  const response = await request("invalid");
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: "INVALID_INPUT" });
});

it("responds privately before SMTP completes and preserves delivered links after errors and limits", async () => {
  const account = await User.create({ email: "existing@example.com", passwordHash: "a hash" });
  try {
    const [existing, unknown] = await Promise.all([request(" EXISTING@example.com "), request("absent@example.com")]);
    expect([existing.status, unknown.status]).toEqual([202, 202]);
    expect(await existing.json()).toEqual(await unknown.json());
    // The test controls the SMTP acknowledgment and releases it only after the HTTP response.
    await vi.waitFor(() => expect(messages).toHaveLength(1));
  } finally { firstDelivery.resolve(); }
  expect(messages[0].to).toEqual([account.email]);
  const link = resetLink(messages[0]);
  expect(link.origin).toBe(origin);
  const token = new URLSearchParams(link.hash.slice(1)).get("token");

  expect((await request(account.email)).status).toBe(202);
  await vi.waitFor(() => expect(messages).toHaveLength(2));
  expect(await findResetChallenge(token)).not.toBeNull();

  const retries = await Promise.all([request(account.email), request(" EXISTING@EXAMPLE.COM ")]);
  expect(retries.map(response => response.status).sort()).toEqual([202, 429]);
  const limited = retries.find(response => response.status === 429)!;
  expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(await limited.json()).toMatchObject({ code: "RATE_LIMITED" });
  await vi.waitFor(() => expect(messages).toHaveLength(3));

  const absentRetries = await Promise.all([request(" ABSENT@example.com "), request("absent@example.com"), request("absent@example.com")]);
  expect(absentRetries.map(response => response.status).sort()).toEqual([202, 202, 429]);
  expect(await findResetChallenge(token)).not.toBeNull();
  expect((await User.collection.findOne({ _id: account._id }))?.passwordResets).toHaveLength(3);
  expect(messages.map(message => message.to)).toEqual([[account.email], [account.email], [account.email]]);
}, 30_000);
