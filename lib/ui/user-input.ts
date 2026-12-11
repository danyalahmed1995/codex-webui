import type { ActiveSessionState } from "@/stores/active-session";
import type { UserInputRequestItem, UserInputResponseRequest } from "@/types/api";

/** Historical or closed questions cannot be submitted again. */
export function pendingUserInputs(state: ActiveSessionState): UserInputRequestItem[] {
  if (state.isReplay || state.status !== "running") return [];
  const result: UserInputRequestItem[] = [];
  for (let i = state.timeline.length - 1; i >= 0; i--) {
    const entry = state.timeline[i];
    if (entry.kind === "turn") break;
    if (entry.item.type === "user_input_request" && !entry.item.resolution) result.push(entry.item);
  }
  return result.reverse();
}

export async function sendUserInput(body: UserInputResponseRequest): Promise<void> {
  const response = await fetch("/api/exec/respond", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(result?.error ?? `HTTP ${response.status}`);
  }
}
