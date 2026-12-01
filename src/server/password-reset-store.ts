import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { dbConnect } from "@/server/persistence/connection";
import { User, type UserRecord } from "@/server/persistence/user";
import { isResetToken } from "@/shared/password-reset";

export const RESET_LIFETIME_MINUTES = 30;
export const RESET_WORK_LEASE_MS = 60_000;
const lifetimeMs = RESET_LIFETIME_MINUTES * 60_000;

type Account = Pick<UserRecord, "_id" | "email" | "authVersion" | "passwordResetRevision">;
type Challenge = Account & { passwordHash: string; digest: string };

function accountFilter(account: Account) {
  return {
    _id: account._id,
    email: account.email,
    authVersion: account.authVersion ?? { $exists: false },
    passwordResetRevision: account.passwordResetRevision ?? { $exists: false },
  };
}

function liveResets(digest?: string) {
  const unexpired = { $gt: ["$$reset.expiresAt", "$$NOW"] };
  return {
    $filter: {
      input: { $ifNull: ["$passwordResets", []] },
      as: "reset",
      cond: digest ? { $and: [unexpired, { $eq: ["$$reset.digest", digest] }] } : unexpired,
    },
  };
}

function liveChallenge(digest: string) {
  return { $gt: [{ $size: liveResets(digest) }, 0] };
}

function digestSecret(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export async function findResetAccount(email: string): Promise<Account | null> {
  await dbConnect();
  return User.findOne({ email }).select("email +authVersion +passwordResetRevision").lean();
}

export async function issueResetToken(account: Account): Promise<string | null> {
  await dbConnect();
  const secret = randomBytes(32).toString("hex");
  const result = await User.collection.updateOne(accountFilter(account), [{
    $set: {
      passwordResets: {
        $concatArrays: [liveResets(), [{ digest: digestSecret(secret), expiresAt: { $add: ["$$NOW", lifetimeMs] } }]],
      },
    },
  }]);
  return result.matchedCount === 1 ? `${account._id}.${secret}` : null;
}

export async function findResetChallenge(token: unknown): Promise<Challenge | null> {
  if (!isResetToken(token)) return null;
  const [id, secret] = token.split(".");
  const digest = digestSecret(secret);
  await dbConnect();
  const user = await User.findOne({ _id: new Types.ObjectId(id), $expr: liveChallenge(digest) })
    .select("email +authVersion +passwordResetRevision +passwordHash").lean();
  return user ? { ...user, digest } : null;
}

function challengeFilter(challenge: Challenge) {
  return { ...accountFilter(challenge), passwordHash: challenge.passwordHash };
}

const workStillActive = { $gt: ["$passwordResetWork.expiresAt", "$$NOW"] };

export async function reserveResetWork(challenge: Challenge, id: string) {
  await dbConnect();
  const account = await User.collection.findOneAndUpdate({
    ...challengeFilter(challenge), $expr: liveChallenge(challenge.digest),
  }, [{
    $set: {
      passwordResetWork: { $cond: [
        workStillActive,
        "$passwordResetWork",
        { id, expiresAt: { $add: ["$$NOW", RESET_WORK_LEASE_MS] } },
      ] },
    },
  }], { projection: { passwordResetWork: 1 }, returnDocument: "after" });
  if (!account) return "invalid";
  return account.passwordResetWork?.id === id ? "reserved" : "busy";
}

export async function releaseResetWork(account: Account, id: string) {
  await dbConnect();
  await User.collection.updateOne({ _id: account._id, "passwordResetWork.id": id }, { $unset: { passwordResetWork: "" } });
}

export async function redeemResetToken(challenge: Challenge, passwordHash: string, workId: string): Promise<boolean> {
  await dbConnect();
  const result = await User.collection.updateOne({
    ...challengeFilter(challenge),
    "passwordResetWork.id": workId,
    $expr: { $and: [liveChallenge(challenge.digest), workStillActive] },
  }, {
    $set: { passwordHash },
    $inc: { authVersion: 1 },
    $unset: { passwordResets: "", passwordResetWork: "" },
    $currentDate: { updatedAt: true },
  });
  return result.modifiedCount === 1;
}
