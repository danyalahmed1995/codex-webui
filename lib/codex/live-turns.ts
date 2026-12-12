import type { AppServerConnection } from "./app-server";
import { InteractionError, hasPendingInteraction } from "./interactions";
import type { LiveTurnControl, SteerRequest } from "@/types/api";

type ActiveTurn = LiveTurnControl & {
  connection: AppServerConnection;
  signal: AbortSignal;
  sending: boolean;
  accepted: Map<string, string>;
};

const globalKey = Symbol.for("codex-webui.live-turns");
const scope = globalThis as typeof globalThis & { [globalKey]?: Map<string, ActiveTurn> };
const turns = scope[globalKey] ?? new Map<string, ActiveTurn>();
scope[globalKey] = turns;

export function registerLiveTurn(control: LiveTurnControl, connection: AppServerConnection, signal: AbortSignal) {
  turns.set(control.id, { ...control, connection, signal, sending: false, accepted: new Map() });
}

export function clearLiveTurn(id: string) { turns.delete(id); }

export async function steerLiveTurn(body: SteerRequest): Promise<void> {
  if (!body || typeof body.controlId !== "string" || typeof body.messageId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(body.messageId) || typeof body.text !== "string" ||
      !body.text.trim() || body.text.length > 100000) {
    throw new InteractionError("Enter a valid follow-up message", 400);
  }
  const turn = turns.get(body.controlId);
  if (!turn || turn.signal.aborted) throw new InteractionError("This task has already ended. Your draft has been kept.", 409);
  const text = body.text.trim();
  const previous = turn.accepted.get(body.messageId);
  if (previous !== undefined) {
    if (previous !== text) throw new InteractionError("Message ID has already been used", 409);
    return;
  }
  if (turn.sending) throw new InteractionError("A follow-up is already being submitted", 409);
  if (hasPendingInteraction(turn.connection)) throw new InteractionError("Answer the pending question before sending more instructions", 409);
  turn.sending = true;
  try {
    // A mismatched or finished turn must fail, never start a fresh execution.
    const result = await turn.connection.request("turn/steer", {
      threadId: turn.threadId, expectedTurnId: turn.turnId,
      clientUserMessageId: body.messageId,
      input: [{ type: "text", text, text_elements: [] }],
    });
    if ((result as { turnId?: string } | null)?.turnId !== turn.turnId) {
      throw new Error("Codex did not acknowledge the expected turn");
    }
    turn.accepted.set(body.messageId, text);
    if (turn.accepted.size > 256) turn.accepted.delete(turn.accepted.keys().next().value!);
  } catch (error) {
    throw new InteractionError(error instanceof Error ? error.message : String(error), 409);
  } finally { turn.sending = false; }
}
