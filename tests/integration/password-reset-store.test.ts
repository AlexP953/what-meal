import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { isolatedDatabase } from "../helpers/database";
import { User } from "@/server/persistence/user";
import { prepareDatabase } from "@/server/persistence/prepare";
import { findResetAccount, findResetChallenge, issueResetToken, redeemResetToken, releaseResetWork, reserveResetWork } from "@/server/password-reset-store";

const database = isolatedDatabase();
beforeAll(async () => { database.configure(); await prepareDatabase(); });
afterAll(() => database.cleanup());

async function account(email: string) {
  const user = await User.create({ email, passwordHash: "old hash" });
  await User.collection.updateOne({ _id: user._id }, { $unset: { authVersion: "" } });
  const snapshot = (await findResetAccount(email))!;
  return { user, snapshot };
}

it("stores private expiring verifiers and serializes redemption against outstanding issuance", async () => {
  const { user, snapshot } = await account("race@example.com");
  const [first, second] = await Promise.all([issueResetToken(snapshot), issueResetToken(snapshot)]);
  const stored = await User.collection.findOne({ _id: user._id });
  expect(stored?.passwordResets).toHaveLength(2);
  expect(stored?.passwordResets?.[0].digest).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(stored?.passwordResets)).not.toContain(first!.split(".")[1]);
  expect(stored?.passwordResets?.[0].expiresAt.getTime() ?? 0).toBeGreaterThan(Date.now() + 29 * 60_000);
  expect((await User.findById(user.id).lean())?.passwordResets).toBeUndefined();

  const challenge = (await findResetChallenge(first!))!;
  expect(await reserveResetWork(challenge, "worker")).toBe("reserved");
  const results = await Promise.all([
    redeemResetToken(challenge, "first hash", "worker"),
    redeemResetToken(challenge, "second hash", "worker"),
    issueResetToken(snapshot),
  ]);
  expect(results.slice(0, 2).filter(Boolean)).toHaveLength(1);
  expect(await issueResetToken(snapshot)).toBeNull();
  for (const token of [first, second, results[2]]) {
    if (typeof token === "string") expect(await findResetChallenge(token)).toBeNull();
  }
  expect(await User.collection.findOne({ _id: user._id })).toMatchObject({
    passwordHash: results[0] ? "first hash" : "second hash", authVersion: 1,
  });
});

it("leaves credentials and the verifier intact after a rejected write", async () => {
  const { user, snapshot } = await account("rejected@example.com");
  const token = (await issueResetToken(snapshot))!;
  const challenge = (await findResetChallenge(token))!;
  expect(await reserveResetWork(challenge, "worker")).toBe("reserved");
  const before = await User.collection.findOne({ _id: user._id });
  const write = vi.spyOn(User.collection, "updateOne").mockRejectedValueOnce(new Error("write rejected"));
  try {
    await expect(redeemResetToken(challenge, "new hash", "worker")).rejects.toThrow("write rejected");
  } finally { write.mockRestore(); }
  expect(await User.collection.findOne({ _id: user._id })).toEqual(before);
  expect(await findResetChallenge(token)).not.toBeNull();
});

it("rejects a verifier at its expiry boundary and prunes it during issuance", async () => {
  const { user, snapshot } = await account("expiry@example.com");
  const token = (await issueResetToken(snapshot))!;
  const challenge = (await findResetChallenge(token))!;
  expect(await reserveResetWork(challenge, "worker")).toBe("reserved");
  await User.collection.updateOne({ _id: user._id }, [{ $set: { "passwordResets": {
    $map: { input: "$passwordResets", as: "reset", in: { $mergeObjects: ["$$reset", { expiresAt: "$$NOW" }] } },
  } } }]);
  expect(await findResetChallenge(token)).toBeNull();
  expect(await redeemResetToken(challenge, "new hash", "worker")).toBe(false);
  await issueResetToken(snapshot);
  expect((await User.collection.findOne({ _id: user._id }))?.passwordResets).toHaveLength(1);
});

it("rejects stale issuance after an email round trip and binds tokens to the original account", async () => {
  const { user, snapshot } = await account("reused@example.com");
  const token = (await issueResetToken(snapshot))!;
  for (const email of ["changed@example.com", user.email]) {
    await User.updateOne({ _id: user._id }, {
      $set: { email }, $inc: { passwordResetRevision: 1 }, $unset: { passwordResets: "" },
    });
  }
  expect(await issueResetToken(snapshot)).toBeNull();
  expect(await findResetChallenge(token)).toBeNull();
  const updated = (await findResetAccount(user.email))!;
  const pendingToken = (await issueResetToken(updated))!;
  await User.deleteOne({ _id: user._id });
  await account(user.email);
  expect(await findResetChallenge(pendingToken)).toBeNull();
});

it("serializes reservations and fences release and redemption by a stale worker", async () => {
  const { user, snapshot } = await account("worker@example.com");
  const token = (await issueResetToken(snapshot))!;
  const challenge = (await findResetChallenge(token))!;
  const workers = ["first", "second"];
  const reservations = await Promise.all(workers.map(id => reserveResetWork(challenge, id)));
  expect(reservations.sort()).toEqual(["busy", "reserved"]);
  const active = (await User.collection.findOne({ _id: user._id }))!.passwordResetWork!.id;
  await User.collection.updateOne({ _id: user._id }, { $set: { "passwordResetWork.expiresAt": new Date(0) } });
  expect(await redeemResetToken(challenge, "new hash", active)).toBe(false);
  expect(await reserveResetWork(challenge, "successor")).toBe("reserved");
  await releaseResetWork(challenge, active);
  expect(await redeemResetToken(challenge, "new hash", active)).toBe(false);
  expect(await reserveResetWork(challenge, "third")).toBe("busy");
  expect(await redeemResetToken(challenge, "new hash", "successor")).toBe(true);
});
