import bcrypt from "bcryptjs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { authClient, isolatedTestApp } from "../helpers/app";
import { isolatedDatabase } from "../helpers/database";
import { prepareDatabase } from "@/server/persistence/prepare";
import { User } from "@/server/persistence/user";
import { findResetAccount, findResetChallenge, issueResetToken } from "@/server/password-reset-store";

const database = isolatedDatabase();
const workspace = isolatedTestApp();
let app: Awaited<ReturnType<typeof workspace.start>>;
beforeAll(async () => {
  database.configure();
  await prepareDatabase();
  app = await workspace.start();
}, 120_000);
afterAll(async () => {
  try { await workspace.cleanup(); }
  finally { await database.cleanup(); }
});

const oldPassword = "existing-password-12";
const newPassword = "replacement-password-12";

function confirm(token?: string, password = newPassword, origin = app.baseUrl) {
  return fetch(`${app.baseUrl}/api/password-reset/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token, password }),
  });
}

it("validates the origin and uses the same public error for all unusable tokens", async () => {
  const user = await User.create({ email: "expired@example.com", passwordHash: "a hash" });
  const expired = (await issueResetToken((await findResetAccount(user.email))!))!;
  await User.collection.updateOne({ _id: user._id }, { $set: { "passwordResets.0.expiresAt": new Date(0) } });

  expect((await confirm(undefined, newPassword, "https://foreign.example")).status).toBe(403);
  const responses = await Promise.all([confirm(), confirm("invalid"), confirm(expired)]);
  expect(responses.map(response => response.status)).toEqual([400, 400, 400]);
  const bodies = await Promise.all(responses.map(response => response.json()));
  expect(bodies[0]).toMatchObject({ code: "INVALID_RESET_TOKEN" });
  expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
}, 60_000);

it("limits bcrypt across links for one account and retries after a stale lease", async () => {
  const account = await User.create({
    email: "busy@example.com", passwordHash: await bcrypt.hash(oldPassword, 4),
  });
  const snapshot = (await findResetAccount(account.email))!;
  const token = (await issueResetToken(snapshot))!;
  const alternate = (await issueResetToken(snapshot))!;
  await User.collection.updateOne({ _id: account._id }, [{
    $set: { passwordResetWork: { id: "another-process", expiresAt: { $add: ["$$NOW", 60_000] } } },
  }]);

  for (const link of [token, alternate]) {
    const response = await confirm(link);
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await response.json()).toMatchObject({ code: "RATE_LIMITED" });
    expect(await findResetChallenge(link)).not.toBeNull();
  }
  expect((await confirm(alternate, "short")).status).toBe(400);

  await User.collection.updateOne({ _id: account._id }, { $set: { "passwordResetWork.expiresAt": new Date(0) } });
  expect((await confirm(token, oldPassword)).status).toBe(400);
  expect(await findResetChallenge(token)).not.toBeNull();
  expect(await findResetChallenge(alternate)).not.toBeNull();
  expect((await confirm(alternate)).status).toBe(200);
}, 60_000);

it.each([
  ["/forgot-password", "Recuperar contraseña | WhatMeal"],
  ["/reset-password", "Cambiar contraseña | WhatMeal"],
])("renders a specific server title for %s", async (path, title) => {
  const response = await fetch(app.baseUrl + path);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain(`<title>${title}</title>`);
}, 60_000);

it("preserves a valid token on password errors and revokes both legacy sessions after one successful concurrent redemption", async () => {
  const account = await User.create({
    email: "recover@example.com", passwordHash: await bcrypt.hash(oldPassword, 4),
  });
  await User.collection.updateOne({ _id: account._id }, { $unset: { authVersion: "" } });

  const clients = [authClient(app.baseUrl), authClient(app.baseUrl)];
  for (const client of clients) {
    await client.signIn(account.email, oldPassword);
    expect((await client.request("/api/meals")).status).toBe(200);
    expect((await client.request("/meals")).status).toBe(200);
  }

  const snapshot = (await findResetAccount(account.email))!;
  const token = (await issueResetToken(snapshot))!;
  const otherToken = (await issueResetToken(snapshot))!;
  const beforeNavigation = await User.collection.findOne({ _id: account._id });
  expect((await fetch(`${app.baseUrl}/reset-password#token=${token}`)).status).toBe(200);
  expect(await User.collection.findOne({ _id: account._id })).toEqual(beforeNavigation);
  for (const password of ["short", "🐱".repeat(19), oldPassword]) {
    const response = await confirm(token, password);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_INPUT" });
    expect(await findResetChallenge(token)).not.toBeNull();
  }

  const responses = await Promise.all([confirm(token), confirm(token)]);
  expect(responses.filter(response => response.status === 200)).toHaveLength(1);
  expect([400, 429]).toContain(responses.find(response => response.status !== 200)?.status);
  expect(responses.every(response => response.headers.getSetCookie().length === 0)).toBe(true);
  const retry = await confirm(token);
  expect(retry.status).toBe(400);
  const consumed = await retry.json();
  expect(consumed).toMatchObject({ code: "INVALID_RESET_TOKEN" });
  expect(await (await confirm(otherToken)).json()).toEqual(consumed);

  for (const client of clients) {
    expect((await client.request("/api/meals")).status).toBe(401);
    const navigation = await client.request("/meals");
    expect(navigation.status).toBe(307);
    expect(navigation.headers.get("location")).toBe("/login");
  }
  const fresh = authClient(app.baseUrl);
  const rejected = await fresh.signIn(account.email, oldPassword);
  expect(new URL((await rejected.json()).url).searchParams.get("error")).toBe("CredentialsSignin");
  await fresh.signIn(account.email, newPassword);
  expect((await fresh.request("/api/meals")).status).toBe(200);
}, 60_000);

it("clears pending links through the existing account update route", async () => {
  const password = "starting-password-12";
  const user = await User.create({ email: "previous@example.com", passwordHash: await bcrypt.hash(password, 4) });
  const client = authClient(app.baseUrl);
  await client.signIn(user.email, password);
  const patch = (body: object) => client.request(`/api/users/${user.id}`, {
    method: "PATCH", headers: { "content-type": "application/json", origin: app.baseUrl }, body: JSON.stringify(body),
  });
  const beforeEmail = (await findResetAccount(user.email))!;
  const emailToken = (await issueResetToken(beforeEmail))!;
  expect((await patch({ email: "updated@example.com" })).status).toBe(200);
  expect((await patch({ email: user.email })).status).toBe(200);
  expect(await findResetChallenge(emailToken)).toBeNull();
  expect(await issueResetToken(beforeEmail)).toBeNull();

  const passwordToken = (await issueResetToken((await findResetAccount(user.email))!))!;
  expect((await patch({ password: newPassword })).status).toBe(200);
  expect(await findResetChallenge(passwordToken)).toBeNull();
}, 60_000);
