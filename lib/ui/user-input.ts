import type { ActiveSessionState } from "@/stores/active-session";
import type { UserInputAnswerReceipt, UserInputRequestItem, UserInputResponseRequest, SteerRequest } from "@/types/api";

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

/** Keep successful answers in the live timeline, not virtual-row state or storage. */
export function buildInputReceipt(item: UserInputRequestItem, body: UserInputResponseRequest, customIds: readonly string[] = []): UserInputAnswerReceipt {
  if (body.text !== undefined) return { source: "composer", text: item.questions.some(q => q.isSecret) ? undefined : body.text };
  return { source: "card", answers: Object.fromEntries(item.questions.map(q => {
    if (q.isSecret) return [q.id, { kind: "secret" as const }];
    const answer = body.answers?.[q.id];
    const value = Array.isArray(answer) ? answer.join(", ") : answer ?? "";
    return [q.id, { kind: customIds.includes(q.id) || !q.options?.some(o => o.label === value) ? "custom" as const : "option" as const, value }];
  })) };
}

export async function sendFollowup(body: SteerRequest): Promise<void> {
  const response = await fetch("/api/exec/steer", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(result?.error ?? `HTTP ${response.status}`);
  }
}
