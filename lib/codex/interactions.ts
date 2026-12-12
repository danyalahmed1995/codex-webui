import type { AppServerConnection } from "./app-server";
import type { UserInputQuestion, UserInputResponseRequest } from "@/types/api";
import { normalizeUserInputAnswers } from "./app-server-events";

type PendingInteraction = {
  connection: AppServerConnection;
  questions: UserInputQuestion[];
  inFlight?: boolean;
} & (
  | { kind: "blocking"; requestId: number | string }
  | { kind: "async"; threadId: string; turnId: string }
);

const globalKey = Symbol.for("codex-webui.pending-interactions");
const scope = globalThis as typeof globalThis & { [globalKey]?: Map<string, PendingInteraction> };
const pending = scope[globalKey] ?? new Map<string, PendingInteraction>();
scope[globalKey] = pending;

export function registerInteraction(id: string, interaction: PendingInteraction): void {
  pending.set(id, interaction);
}

export function expireBlockingInteraction(connection: AppServerConnection, requestId: number | string): string | null {
  for (const [id, interaction] of pending) {
    if (interaction.connection === connection && interaction.kind === "blocking" && interaction.requestId === requestId) {
      // A response already being submitted will be reconciled by the client.
      if (interaction.inFlight) return null;
      pending.delete(id);
      return id;
    }
  }
  return null;
}

export function hasPendingInteraction(connection: AppServerConnection): boolean {
  for (const interaction of pending.values()) if (interaction.connection === connection) return true;
  return false;
}

export function clearConnectionInteractions(connection: AppServerConnection): void {
  for (const [id, interaction] of pending) {
    if (interaction.connection === connection) pending.delete(id);
  }
}

export class InteractionError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

const MAX_ANSWER_LENGTH = 16000;

function validateAnswers(questions: UserInputQuestion[], answers: UserInputResponseRequest["answers"]) {
  if (!answers || typeof answers !== "object" || Array.isArray(answers) || Object.keys(answers).length !== questions.length) {
    throw new InteractionError("Answer every question before submitting", 400);
  }
  const clean = Object.fromEntries(questions.map(question => {
    const raw = Object.prototype.hasOwnProperty.call(answers, question.id) ? answers[question.id] : undefined;
    const values = typeof raw === "string" ? [raw] : raw;
    if (!Array.isArray(values) || values.length === 0 || values.some(value => typeof value !== "string" || !value.trim() || value.length > MAX_ANSWER_LENGTH)) {
      throw new InteractionError("Invalid or missing question answer", 400);
    }
    if (question.options?.length && !question.isOther && values.some(value => !question.options!.some(option => option.label === value))) {
      throw new InteractionError("Select one of the available options", 400);
    }
    return [question.id, values];
  }));
  return clean;
}

/** Keep a question claim until its RPC succeeds. A rejected steer can be
 * retried; simultaneous submissions cannot send the same answer twice. */
export async function submitInteraction(body: UserInputResponseRequest): Promise<void> {
  const interaction = pending.get(body.interactionId);
  if (!interaction) throw new InteractionError("This question has expired or was already answered", 404);
  if (interaction.inFlight) throw new InteractionError("An answer is already being submitted", 409);
  let text: string | undefined;
  let answers: Record<string, string[]> | undefined;
  if (body.text !== undefined) {
    if (interaction.kind !== "async") throw new InteractionError("Use the question card for blocking input", 400);
    if (body.answers !== undefined || typeof body.text !== "string" || !body.text.trim() || body.text.length > MAX_ANSWER_LENGTH) {
      throw new InteractionError("Enter a valid answer", 400);
    }
    text = body.text.trim();
  } else {
    answers = validateAnswers(interaction.questions, body.answers);
    if (interaction.kind === "async") {
      text = interaction.questions.map(q => `${q.question}\nAnswer: ${answers![q.id].join(", ")}`).join("\n\n");
    }
  }

  interaction.inFlight = true;
  try {
    if (interaction.kind === "blocking") {
      interaction.connection.respond(interaction.requestId, normalizeUserInputAnswers(answers!));
    } else {
      // Use the existing app-server connection and its exact active turn.
      // Never start another execution or change permissions to deliver input.
      await interaction.connection.request("turn/steer", {
        threadId: interaction.threadId,
        expectedTurnId: interaction.turnId,
        input: [{ type: "text", text, text_elements: [] }],
      });
    }
    pending.delete(body.interactionId);
  } catch (error) {
    throw new InteractionError(error instanceof Error ? error.message : String(error), 409);
  } finally {
    interaction.inFlight = false;
  }
}
