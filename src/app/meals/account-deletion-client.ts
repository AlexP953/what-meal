import { ACCOUNT_DELETED_MESSAGE, EXPECTED_ACCOUNT_HEADER } from "@/shared/user";
import { isDiarySessionLost } from "./diary-client";

export type DeletionError = "rejected" | "uncertain";
export type DeletionResult = "confirmed" | "session-lost" | DeletionError;

export async function requestAccountDeletion(userId: string): Promise<DeletionResult> {
  try {
    const response = await fetch(`/api/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
      headers: { [EXPECTED_ACCOUNT_HEADER]: userId },
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (isDiarySessionLost(response)) return "session-lost";
    if (response.status >= 400 && response.status < 500) return "rejected";
    if (response.status === 200 && (await response.json())?.message === ACCOUNT_DELETED_MESSAGE) return "confirmed";
  } catch {
    // The server might have committed the deletion before the connection failed.
  }
  return "uncertain";
}
