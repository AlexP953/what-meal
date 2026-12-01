import { isResetToken } from "@/shared/password-reset";

export function readResetFragment(
  location: Pick<Location, "hash" | "pathname" | "search">,
  history: Pick<History, "state" | "replaceState">,
) {
  const { hash, pathname, search } = location;
  if (!hash) return null;
  history.replaceState(history.state, "", pathname + search);
  const token = new URLSearchParams(hash.slice(1)).get("token");
  return isResetToken(token) ? token : null;
}

type Confirmation =
  | { kind: "changed" | "invalid" }
  | { kind: "error"; message: string; password?: true };

export async function submitResetConfirmation(token: string, password: string): Promise<Confirmation> {
  try {
    const response = await fetch("/api/password-reset/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password }),
    });
    if (response.status === 200) return { kind: "changed" };
    if (response.status === 429) {
      return { kind: "error", message: "Ya hay un cambio en curso. Espera un momento y vuelve a intentarlo." };
    }
    if (response.status === 400) {
      const error = await response.json().catch(() => null);
      if (error?.code === "INVALID_RESET_TOKEN") return { kind: "invalid" };
      if (error?.code === "INVALID_INPUT" && typeof error.error === "string") {
        return { kind: "error", password: true, message: error.error };
      }
    }
    return { kind: "error", message: "No se pudo cambiar la contraseña. Inténtalo más tarde." };
  } catch {
    return { kind: "error", message: "No se pudo conectar. Comprueba tu conexión e inténtalo de nuevo." };
  }
}
