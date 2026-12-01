import { afterEach, expect, it, vi } from "vitest";
import { submitResetRequest } from "@/app/forgot-password/submit";

afterEach(() => vi.unstubAllGlobals());

it("posts the email and uses the same confirmation for any accepted request", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ message: "first" }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ message: "second" }, { status: 202 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(submitResetRequest("owner@example.com")).resolves.toBe("accepted");
  await expect(submitResetRequest("absent@example.com")).resolves.toBe("accepted");
  expect(fetcher).toHaveBeenNthCalledWith(1, "/api/password-reset/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "owner@example.com" }),
  });
});

it.each([[400, "invalid"], [429, "limited"], [503, "unavailable"]])("handles response %s as %s", async (status, result) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status })));
  await expect(submitResetRequest("owner@example.com")).resolves.toBe(result);
});

it("reports a connection failure", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));
  await expect(submitResetRequest("owner@example.com")).resolves.toBe("connection");
});
