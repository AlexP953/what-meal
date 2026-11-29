import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { encode } from "next-auth/jwt";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prepareDatabase } from "@/server/persistence/prepare";
import { User } from "@/server/persistence/user";
import { authClient, isolatedTestApp } from "../helpers/app";
import { isolatedDatabase } from "../helpers/database";

const panel = "/admin/cuentas";
const endpoint = "/api/admin/accounts/search";
const password = "synthetic-panel-password";
const secret = randomBytes(32).toString("hex");
const database = isolatedDatabase();
const workspace = isolatedTestApp();
let app: Awaited<ReturnType<typeof workspace.start>>;
let admin: Awaited<ReturnType<typeof User.findOne>>;

beforeAll(async () => {
  database.configure();
  await prepareDatabase();
  const passwordHash = await bcrypt.hash(password, 12);
  [admin] = await User.create([
    { email: "admin@example.test", role: "admin", passwordHash },
    { email: "regular@example.test", passwordHash },
  ]);
  app = await workspace.start("dev", { AUTH_SECRET: secret });
}, 60_000);

afterAll(async () => {
  try { await workspace.cleanup(); }
  finally { await database.cleanup(); }
});

it("guards direct navigation and renders an initially empty panel for a verified administrator", async () => {
  const anonymous = await authClient(app.baseUrl).request(panel);
  expect(anonymous.status).toBe(307);
  expect(anonymous.headers.get("location")).toBe("/login");

  const regular = authClient(app.baseUrl);
  await regular.signIn("regular@example.test", password);
  expect(await (await regular.request(panel)).text()).toContain("Permisos insuficientes");

  const operator = authClient(app.baseUrl);
  await operator.signIn("admin@example.test", password);
  const page = await operator.request(panel);
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain("<title>Consultar cuentas | WhatMeal</title>");
  expect(html).toContain("Introduce un nombre o correo");
  expect(html).not.toMatch(/regular@example\.test|admin@example\.test/);

  const search = () => operator.request(endpoint, {
    method: "POST",
    headers: { origin: app.baseUrl, "content-type": "application/json" },
    body: JSON.stringify({ query: "regular", page: 1 }),
  });
  expect((await search()).status).toBe(200);
  await User.updateOne({ _id: admin!._id }, { role: "user" });
  try {
    expect((await search()).status).toBe(403);
    expect(await (await operator.request(panel)).text()).toContain("Permisos insuficientes");
  } finally {
    await User.updateOne({ _id: admin!._id }, { role: "admin" });
  }
}, 30_000);

it("distinguishes unavailable session verification from a denied session", async () => {
  const unavailable = isolatedTestApp();
  try {
    const down = await unavailable.start("dev", {
      AUTH_SECRET: secret,
      MONGODB_URI: "mongodb://127.0.0.1:1",
    });
    const salt = "authjs.session-token";
    const token = await encode({ secret, salt, token: {
      uid: admin!.id, authVersion: 0, signedInAt: Date.now(),
    } });
    const headers = { cookie: `${salt}=${token}` };
    const page = await fetch(down.baseUrl + panel, { headers, redirect: "manual" });
    expect(await page.text()).toContain("No pudimos verificar tu sesión");
    const response = await fetch(down.baseUrl + endpoint, {
      method: "POST", headers, body: JSON.stringify({ query: "regular", page: 1 }),
    });
    expect(response.status).toBe(503);
  } finally {
    await unavailable.cleanup();
  }
}, 60_000);
