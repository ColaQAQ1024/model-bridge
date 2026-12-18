import { createHash } from "node:crypto";
import * as vscode from "vscode";
import { mapRole } from "./utils";

/**
 * Find a stable per-conversation source for the prompt cache key. The host may provide the
 * conversation id in `modelOptions._conversationId`; otherwise the first user message is the
 * anchor every later turn of the same chat shares.
 */
function findConversationSource(
	messages: readonly vscode.LanguageModelChatRequestMessage[],
	options?: vscode.ProvideLanguageModelChatResponseOptions
): string | undefined {
	const raw = options?.modelOptions?.["_conversationId"];
	if (typeof raw === "string" && raw.trim()) {
		return `conversation:${raw.trim()}`;
	}

	for (const message of messages) {
		if (mapRole(message) !== "user") {
			continue;
		}
		let text = "";
		for (const part of message.content ?? []) {
			if (part instanceof vscode.LanguageModelTextPart) {
				text += part.value;
			}
		}
		const trimmed = text.trim();
		if (trimmed) {
			return `message:${trimmed}`;
		}
	}

	return undefined;
}

/**
 * Build a conversation-stable id. The same value serves as the gateway's `prompt_cache_key`
 * and as the Codex-compatible `session_id` header, so every turn of one chat lands on the
 * same channel and the same upstream prompt-cache bucket.
 */
export function createConversationId(
	modelBaseId: string,
	messages: readonly vscode.LanguageModelChatRequestMessage[],
	options?: vscode.ProvideLanguageModelChatResponseOptions
): string {
	const source = findConversationSource(messages, options) ?? `window:${vscode.env.sessionId}`;
	const hash = createHash("sha256").update(source).digest("hex").slice(0, 16);
	return `modelbridge-${modelBaseId}-${hash}`;
}

/**
 * Build a `prompt_cache_key` that stays constant across the turns of one conversation while
 * differing between conversations. A model-wide constant makes every chat share one gateway
 * affinity key and one provider cache bucket.
 */
export function createPromptCacheKey(
	modelBaseId: string,
	messages: readonly vscode.LanguageModelChatRequestMessage[],
	options?: vscode.ProvideLanguageModelChatResponseOptions
): string {
	return createConversationId(modelBaseId, messages, options);
}

/**
 * Add the `session_id` header unless the user configured one explicitly (any casing, or the
 * hyphenated `Session-Id` alias).
 */
export function withSessionIdHeader(headers: Record<string, string>, sessionId: string): Record<string, string> {
	const hasSessionId = Object.keys(headers).some((key) => {
		const lower = key.toLowerCase();
		return lower === "session_id" || lower === "session-id";
	});
	return hasSessionId ? headers : { ...headers, session_id: sessionId };
}
