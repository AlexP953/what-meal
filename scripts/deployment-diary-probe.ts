import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { addMealSchema } from "../src/lib/validations";
import { authClient } from "../tests/helpers/app";
import type { ListedMeal, PublicMeal } from "../src/shared/meal";

const fixture = { name: "Deployment test meal", type: "lunch", date: "2024-02-29", reaction: "good" };
const removable = { name: "Deployment test meal to remove", type: "dinner", date: "2024-03-01", reaction: "bad" };
const changes = { name: "Updated deployment test meal", reaction: "neutral", notes: "Persistence check" };
const collection = "/api/meals";

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const snapshotSchema = z.object({
  version: z.literal(2).optional(),
  email: z.string().min(1),
  password: z.string().min(1),
  meal: z.looseObject({
    ...addMealSchema.shape,
    name: z.string().min(1),
    _id: objectId,
    id: objectId,
    userId: objectId,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  }),
  deletedId: objectId.optional(),
}).refine(({ version, meal, deletedId }) =>
  (version === undefined || deletedId !== undefined) && meal.id !== deletedId,
);

async function json<T>(response: Response, status: number): Promise<T> {
  assert.equal(response.status, status);
  return response.json();
}

async function main() {
  const [flag, mode, address, snapshot] = process.argv.slice(2);
  const url = URL.parse(address ?? "");
  if (flag !== "--disposable" || (mode !== "seed" && mode !== "read") ||
    !url || url.protocol !== "https:" || address !== url.origin || !snapshot ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    throw new Error("Use --disposable seed|read https://host snapshot.json with certificate validation enabled.");
  }

  const expected = mode === "read" ? snapshotSchema.parse(JSON.parse(await readFile(snapshot, "utf8"))) : undefined;
  const email = expected?.email ?? `deployment-probe-${randomUUID()}@example.com`;
  const password = expected?.password ?? randomBytes(32).toString("hex");
  const client = authClient(url.origin);
  const anonymous = await json<{ code: string }>(await client.request(collection), 401);
  assert.equal(anonymous.code, "UNAUTHORIZED");

  if (mode === "seed") {
    assert.equal((await client.request("/register")).status, 200);
    const account = await json<{ role: string }>(await client.request("/api/users", {
      method: "POST",
      headers: { "content-type": "application/json", origin: url.origin },
      body: JSON.stringify({ email, password }),
    }), 201);
    assert.equal(account.role, "user");
  }

  const signIn = await client.signIn(email, password, "https://foreign.example/meals");
  const sessionCookie = signIn.headers.getSetCookie().find(cookie => cookie.startsWith("__Secure-authjs.session-token="));
  assert.ok(sessionCookie?.split(";").some(attribute => attribute.trim().toLowerCase() === "secure"));
  const redirect = await json<{ url: string }>(signIn, 200);
  assert.equal(new URL(redirect.url).origin, url.origin);
  const session = await json<{ user: { id: string; role: string } }>(await client.request("/api/auth/session"), 200);
  assert.ok(session.user?.id);
  assert.equal(session.user.role, "user");
  assert.equal((await client.request("/meals")).status, 200);

  const write = (path: string, method: "POST" | "PATCH", body: object, origin = url.origin) => client.request(path, {
    method, headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
  });
  const list = async (query = "") => json<ListedMeal[]>(await client.request(collection + query), 200);
  let id: string;
  let deletedId: string | undefined;
  if (expected) {
    id = expected.meal.id;
    deletedId = expected.deletedId;
  } else {
    const forbidden = await json<{ code: string }>(await write(collection, "POST", fixture, "https://foreign.example"), 403);
    assert.equal(forbidden.code, "FORBIDDEN_ORIGIN");
    const first = await json<ListedMeal>(await write(collection, "POST", fixture), 201);
    const second = await json<ListedMeal>(await write(collection, "POST", removable), 201);
    id = first.id;
    deletedId = second.id;
    const initial = await list();
    assert.deepEqual(initial.map(({ id, user, name, type, date, reaction }) => ({ id, user, name, type, date, reaction })), [
      { ...removable, id: deletedId, user: session.user.id },
      { ...fixture, id, user: session.user.id },
    ]);
    for (const [query, ids] of [
      ["?type=lunch", [id]],
      ["?reaction=bad", [deletedId]],
      ["?dateFrom=2024-03-01", [deletedId]],
      ["?dateTo=2024-02-29", [id]],
      ["?type=lunch&reaction=good&dateFrom=2024-02-29&dateTo=2024-02-29", [id]],
      ["?type=dinner&reaction=good&dateFrom=2024-02-29&dateTo=2024-02-29", []],
      ["?type=lunch&reaction=bad&dateFrom=2024-02-29&dateTo=2024-02-29", []],
      ["?type=lunch&reaction=good&dateFrom=2024-03-01", []],
      ["?type=lunch&reaction=good&dateTo=2024-02-28", []],
    ] as const) {
      assert.deepEqual((await list(query)).map(item => item.id), ids);
    }
    await json(await write(`${collection}/${id}`, "PATCH", changes), 200);
    assert.equal((await client.request(`${collection}/${deletedId}`, {
      method: "DELETE", headers: { origin: url.origin },
    })).status, 200);
  }

  const { meal } = await json<{ meal: PublicMeal }>(await client.request(`${collection}/${id}`), 200);
  const meals = await list();
  assert.equal(meal.userId, session.user.id);
  if (expected) {
    assert.deepEqual(meal, expected.meal);
  } else {
    for (const [key, value] of Object.entries({ ...fixture, ...changes })) {
      assert.equal(meal[key as keyof PublicMeal], value);
    }
  }
  if (deletedId) {
    assert.deepEqual(meals.map(item => [item.id, item.user, item.name, item.reaction]), [
      [id, session.user.id, meal.name, meal.reaction],
    ]);
    const missing = await json<{ code: string }>(await client.request(`${collection}/${deletedId}`), 404);
    assert.equal(missing.code, "MEAL_NOT_FOUND");
  } else {
    assert.ok(meals.some(item => item.id === id && item.user === session.user.id));
  }

  assert.equal((await client.signOut()).status, 200);
  assert.equal(await json(await client.request("/api/auth/session"), 200), null);
  const signedOut = await json<{ code: string }>(await client.request(collection), 401);
  assert.equal(signedOut.code, "UNAUTHORIZED");
  const diary = await client.request("/meals");
  assert.equal(diary.status, 307);
  assert.equal(new URL(diary.headers.get("location") ?? "", url.origin).href, url.origin + "/login");

  if (mode === "seed") {
    const saved = snapshotSchema.parse({ version: 2, email, password, meal, deletedId });
    await writeFile(snapshot, JSON.stringify(saved), { mode: 0o600, flag: "wx" });
  }
  console.log(`Deployment diary probe ${mode} passed.`);
}

void main().catch(() => {
  console.error("Deployment diary probe failed. Check HTTPS and use a disposable deployment and a private snapshot path.");
  process.exitCode = 1;
});
