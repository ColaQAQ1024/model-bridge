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
 * Build a `prompt_cache_key` that stays constant across the turns of one conversation while
 * differing between conversations. A model-wide constant makes every chat share one gateway
 * affinity key and one provider cache bucket.
 */
export function createPromptCacheKey(
	modelBaseId: string,
	messages: readonly vscode.LanguageModelChatRequestMessage[],
	options?: vscode.ProvideLanguageModelChatResponseOptions
): string {
	const source = findConversationSource(messages, options) ?? `window:${vscode.env.sessionId}`;
	const hash = createHash("sha256").update(source).digest("hex").slice(0, 16);
	return `modelbridge-${modelBaseId}-${hash}`;
}
