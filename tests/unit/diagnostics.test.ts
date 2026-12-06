import { describe, expect, it } from "vitest";
import { describeMongoTarget, diagnosticError } from "@/server/diagnostics";

describe("production diagnostics", () => {
  it("redacts MongoDB URIs and credential-like values", () => {
    const details = diagnosticError(new Error("connect mongodb+srv://app:secret@cluster.example/db password=other-secret"));

    expect(details.message).toBe("connect mongodb://[REDACTED] password=[REDACTED]");
    expect(details.message).not.toContain("secret");
    expect(details.message).not.toContain("cluster.example");
  });

  it("describes a MongoDB target without exposing credentials", () => {
    expect(describeMongoTarget("mongodb+srv://app:secret@cluster.example/whatmeal", "whatmeal")).toEqual({
      scheme: "mongodb+srv",
      host: "cluster.example",
      database: "whatmeal",
      usernamePresent: true,
    });
  });
});
