export async function submitResetRequest(email: string) {
  try {
    const response = await fetch("/api/password-reset/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    if (response.status === 202) return "accepted";
    if (response.status === 400) return "invalid";
    if (response.status === 429) return "limited";
    return "unavailable";
  } catch {
    return "connection";
  }
}
