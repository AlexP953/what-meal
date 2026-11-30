import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { encode } from "next-auth/jwt";
import { isolatedDatabase } from "../helpers/database";
import { prepareDatabase } from "@/server/persistence/prepare";
import { User } from "@/server/persistence/user";
import { GET as list } from "@/app/api/users/route";
import { POST } from "@/app/api/admin/accounts/search/route";

const state = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: state.cookie }) }));

const database = isolatedDatabase();
let admin: string;
let regular: string;
const secret = "admin-account-search-test-only-secret";

beforeAll(async () => {
  database.configure();
  vi.stubEnv("AUTH_SECRET", secret);
  vi.stubEnv("AUTH_URL", "http://localhost");
  await prepareDatabase();
  const [first, second] = await User.create([
    { email: "operator@example.test", passwordHash: "synthetic-hash", role: "admin" },
    { email: "ordinary@example.test", passwordHash: "synthetic-hash" },
  ]);
  admin = first.id;
  regular = second.id;
  await User.insertMany(Array.from({ length: 27 }, (_, index) => ({
    email: `fixture-${String(26 - index).padStart(2, "0")}@example.test`,
    name: index === 26 ? "Ana [QA]." : undefined,
    passwordHash: "synthetic-hash",
    fcmToken: "synthetic-token",
  })));
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  vi.unstubAllEnvs();
  await database.cleanup();
});

async function login(uid: string) {
  const salt = "authjs.session-token";
  const token = await encode({ secret, salt, token: { uid, authVersion: 0, signedInAt: Date.now() } });
  state.cookie = `${salt}=${token}`;
}

function search(body: unknown, origin = "http://localhost") {
  return POST(new Request("http://localhost/api/admin/accounts/search", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}

it("checks origin, current role and session availability before reading accounts", async () => {
  const body = { query: "fixture", page: 1 };
  const find = vi.spyOn(User, "find");
  expect((await search(body)).status).toBe(401);
  await login(regular);
  expect((await search(body)).status).toBe(403);
  await login(admin);
  expect((await search(body, "https://other.example.test")).status).toBe(403);
  await User.updateOne({ _id: admin }, { role: "user" });
  try {
    expect((await search(body)).status).toBe(403);
  } finally {
    await User.updateOne({ _id: admin }, { role: "admin" });
  }
  vi.spyOn(User, "findById").mockImplementationOnce(() => { throw new Error("Synthetic database failure"); });
  const unavailable = await search(body);
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toMatchObject({ code: "PERSISTENCE_UNAVAILABLE" });
  expect(find).not.toHaveBeenCalled();
});

it("returns an empty page without a match query and rejects invalid request bodies", async () => {
  await login(admin);
  const find = vi.spyOn(User, "find");
  const empty = await search({ query: "  ", page: 1 });
  expect(empty.headers.get("cache-control")).toBe("private, no-store");
  expect(await empty.json()).toEqual({ accounts: [], hasNext: false });
  for (const body of [
    { query: "x".repeat(255), page: 1 },
    { query: {}, page: 1 },
    { query: "a\u0000b", page: 1 },
    { query: "fixture", page: 0 },
    { query: "fixture", page: 1.5 },
    { query: "fixture", page: Number.MAX_SAFE_INTEGER },
    { query: "fixture", page: "1" },
    { query: "fixture", page: 1, sort: "name" },
  ]) {
    expect((await search(body)).status).toBe(400);
  }
  expect(find).not.toHaveBeenCalled();
});

it("matches literal text, projects four fields and pages by email in ascending order", async () => {
  await login(admin);
  const literal = await search({ query: "  aNA [qa].  ", page: 1 });
  expect(literal.headers.get("cache-control")).toBe("private, no-store");
  expect(await literal.json()).toEqual({
    accounts: [{ name: "Ana [QA].", email: "fixture-00@example.test", role: "user", createdAt: expect.any(String) }],
    hasNext: false,
  });
  expect(await (await search({ query: ".*", page: 1 })).json()).toEqual({ accounts: [], hasNext: false });

  const first = await (await search({ query: " FIXTURE- ", page: 1 })).json();
  const second = await (await search({ query: " FIXTURE- ", page: 2 })).json();
  expect(first.hasNext).toBe(true);
  expect(first.accounts).toHaveLength(25);
  expect(second.hasNext).toBe(false);
  expect(second.accounts).toHaveLength(2);
  const accounts = [...first.accounts, ...second.accounts];
  expect(accounts.map(row => row.email)).toEqual(Array.from({ length: 27 }, (_, index) =>
    `fixture-${String(index).padStart(2, "0")}@example.test`));
  expect(accounts[26]).toEqual({
    name: null, email: "fixture-26@example.test", role: "user", createdAt: expect.any(String),
  });

  const legacy = await list();
  expect(legacy.status).toBe(200);
  const { users } = await legacy.json();
  expect(users).toContainEqual({
    _id: expect.any(String), name: "Ana [QA].", email: "fixture-00@example.test",
    role: "user", createdAt: expect.any(String),
  });
});
