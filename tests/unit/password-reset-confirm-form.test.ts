import { afterEach, expect, it, vi } from "vitest";
import { readResetFragment, submitResetConfirmation } from "@/app/reset-password/submit";

afterEach(() => vi.unstubAllGlobals());

const token = `${"a".repeat(24)}.${"b".repeat(64)}`;

it("keeps the verifier in memory and removes the fragment from the current history entry", () => {
  const state = { currentPage: "/reset-password" };
  const history = { state, replaceState: vi.fn() };
  const location = { pathname: "/reset-password", search: "?source=mail", hash: `#token=${token}` };
  expect(readResetFragment(location, history)).toBe(token);
  expect(history.replaceState).toHaveBeenCalledWith(state, "", "/reset-password?source=mail");
});

it("clears malformed fragments and ignores query strings as token sources", () => {
  const history = { state: null, replaceState: vi.fn() };
  expect(readResetFragment({ pathname: "/reset-password", search: "", hash: "#token=malformed" }, history)).toBeNull();
  expect(history.replaceState).toHaveBeenCalledWith(null, "", "/reset-password");
  expect(readResetFragment({ pathname: "/reset-password", search: `?token=${token}`, hash: "" }, history)).toBeNull();
  expect(history.replaceState).toHaveBeenCalledTimes(1);
});

it("posts the token and password only in the body and handles a successful change", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ message: "Contraseña actualizada." }));
  vi.stubGlobal("fetch", fetcher);
  await expect(submitResetConfirmation(token, "new-password-12")).resolves.toEqual({ kind: "changed" });
  expect(fetcher).toHaveBeenCalledWith("/api/password-reset/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, password: "new-password-12" }),
  });
});

it("preserves password feedback but sends an unusable link to the request flow", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ code: "INVALID_INPUT", error: "Elige otra contraseña." }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ code: "INVALID_RESET_TOKEN" }, { status: 400 })));
  await expect(submitResetConfirmation(token, "old-password-12")).resolves.toEqual({
    kind: "error", password: true, message: "Elige otra contraseña.",
  });
  await expect(submitResetConfirmation(token, "new-password-12")).resolves.toEqual({ kind: "invalid" });
});

it("lets the same form retry while the account has a confirmation in progress", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 429 })));
  await expect(submitResetConfirmation(token, "new-password-12")).resolves.toEqual({
    kind: "error", message: "Ya hay un cambio en curso. Espera un momento y vuelve a intentarlo.",
  });
});
