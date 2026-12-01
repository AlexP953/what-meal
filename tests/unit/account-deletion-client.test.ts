import { afterEach, expect, it, vi } from "vitest";
import { requestAccountDeletion } from "@/app/meals/account-deletion-client";

afterEach(() => vi.unstubAllGlobals());

it("binds the confirmed deletion to the account and checks the server acknowledgment", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ message: "Usuario eliminado" }));
  vi.stubGlobal("fetch", fetcher);

  await expect(requestAccountDeletion("account-id")).resolves.toBe("confirmed");
  expect(fetcher).toHaveBeenCalledWith("/api/users/account-id", {
    method: "DELETE", headers: { "X-Expected-Account": "account-id" },
    redirect: "error", signal: expect.any(AbortSignal),
  });
});

it.each([
  [new Response(null, { status: 401 }), "session-lost"],
  [new Response(null, { status: 409 }), "session-lost"],
  [new Response(null, { status: 403 }), "rejected"],
  [new Response(null, { status: 503 }), "uncertain"],
  [new Response("<html>Another response</html>"), "uncertain"],
  [Response.json({ message: "Another response" }), "uncertain"],
])("distinguishes an unsuccessful response (%#)", async (response, expected) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  await expect(requestAccountDeletion("account-id")).resolves.toBe(expected);
});

it("reports an interrupted request as uncertain", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("Timed out", "TimeoutError")));
  await expect(requestAccountDeletion("account-id")).resolves.toBe("uncertain");
});
