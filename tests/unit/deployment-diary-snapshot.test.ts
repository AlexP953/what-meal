import { describe, expect, it } from "vitest";
import { snapshotSchema } from "../../scripts/deployment-diary-snapshot";

const mealId = "a".repeat(24);
const deletedId = "b".repeat(24);
const legacySnapshot = {
  email: "diary-probe@example.com",
  password: "example-probe-password",
  meal: {
    _id: mealId,
    id: mealId,
    userId: "c".repeat(24),
    name: "Avena de prueba",
    date: "2024-02-29",
    type: "breakfast",
    reaction: "good",
    createdAt: "2024-02-29T08:00:00.000Z",
    updatedAt: "2024-02-29T08:00:00.000Z",
  },
};

describe("deployment diary snapshot compatibility", () => {
  it.each([
    ["unversioned without a deleted ID", legacySnapshot],
    ["unversioned with a deleted ID", { ...legacySnapshot, deletedId }],
    ["version 2 with a deleted ID", { ...legacySnapshot, version: 2, deletedId }],
  ])("preserves a snapshot %s", (_format, snapshot) => {
    expect(snapshotSchema.parse(snapshot)).toStrictEqual(snapshot);
  });

  it("rejects version 2 without a deleted ID", () => {
    expect(snapshotSchema.safeParse({ ...legacySnapshot, version: 2 }).success).toBe(false);
  });
});
