import * as vscode from "vscode";
import { CancellationToken, LanguageModelChatInformation } from "vscode";

import type { HFApiMode, HFModelItem, HFModelsResponse } from "./types";
import {
	createReasoningEffortConfigurationSchema,
	type ModelPickerChatInformation,
	isReasoningEffortValue,
} from "./modelConfiguration";
import { normalizeUserModels } from "./utils";
import { fillMissingModelMetadata } from "./modelMetadata";
import { VersionManager } from "./versionManager";
import { fetchGeminiModels } from "./gemini/geminiApi";
import { fetchOllamaModels } from "./ollama/ollamaApi";
import { logger } from "./logger";

const DEFAULT_CONTEXT_LENGTH = 128000;
const DEFAULT_MAX_TOKENS = 4096;
const EXTENSION_LABEL = "Model Bridge";
const MODELS_CACHE_TTL_MS = 30_000;
const MODELS_FETCH_TIMEOUT_MS = 15_000;

let modelsCache: { key: string; at: number; models: HFModelItem[] } | undefined;

/** Drop the cached `/models` listing, e.g. after the user edits configuration. */
export function invalidateModelsCache(): void {
	modelsCache = undefined;
}

/**
 * A model needs room for at least this many input tokens. Anything less makes the prompt
 * (system message + tool definitions) exceed the window before the user types anything.
 */
const MIN_INPUT_TOKENS = 1024;

/**
 * Never give the output budget more than this share of the context window, so the prompt
 * always keeps a usable slice.
 */
const MAX_OUTPUT_RATIO = 0.75;

/**
 * Split a configured context window into input and output budgets.
 *
 * Providers often advertise a context window that is really a shared ceiling, and some
 * publish the same number for `context_length` and `max_completion_tokens`. Copying the
 * output budget straight into `maxOutputTokens` then leaves almost nothing for input,
 * which surfaces as "static system messages and tool definitions exceed this model's
 * context budget". Trim the output budget so input always keeps a usable slice.
 *
 * Configurations that already leave room (the common case) are returned unchanged.
 */
export function resolveTokenBudget(
	contextLength: number,
	requestedOutput: number
): { maxInput: number; maxOutput: number } {
	const context = Math.max(1, Math.floor(contextLength));
	const output = Math.max(1, Math.floor(requestedOutput));
	const inputFloor = Math.min(MIN_INPUT_TOKENS, Math.floor(context / 2));
	const maxOutput = Math.max(1, Math.min(output, Math.floor(context * MAX_OUTPUT_RATIO), context - inputFloor));
	return { maxInput: Math.max(1, context - maxOutput), maxOutput };
}

/**
 * Build the model picker hover text: source plus the capabilities the user configured.
 */
function buildModelTooltip(info: {
	detail: string;
	contextLength: number;
	maxOutput: number;
	toolCalling: boolean;
	imageInput: boolean;
}): string {
	const lines = [
		info.detail,
		`上下文：${info.contextLength.toLocaleString("en-US")} tokens · 最大输出：${info.maxOutput.toLocaleString("en-US")} tokens`,
		`工具调用：${info.toolCalling ? "是" : "否"} · 图片输入：${info.imageInput ? "是" : "否"}`,
	];
	return lines.join("\n");
}

/**
 * Get the list of available language models contributed by this provider
 * @param options Options which specify the calling context of this function
 * @param token A cancellation token which signals if the user cancelled the request or not
 * @returns A promise that resolves to the list of available language models
 */
export async function prepareLanguageModelChatInformation(
	options: { silent: boolean },
	_token: CancellationToken,
	secrets: vscode.SecretStorage
): Promise<LanguageModelChatInformation[]> {
	// Check for user-configured models first
	const config = vscode.workspace.getConfiguration();
	const userModels = normalizeUserModels(config.get<unknown>("modelbridge.models", []));

	let infos: ModelPickerChatInformation[];
	if (userModels && userModels.length > 0) {
		// Fill in catalog metadata (reasoning effort levels, capabilities) for hand-written models.
		// Values already set in the user's configuration win; lookups are cached after the first call.
		const enrichedModels = await Promise.all(
			userModels.filter((m) => !m.id.startsWith("__provider__")).map((m) => fillMissingModelMetadata(m))
		);
		// Return user-provided models directly
		infos = enrichedModels.map((m) => {
			const contextLen = m?.context_length ?? DEFAULT_CONTEXT_LENGTH;
			const requestedOutput = m?.max_completion_tokens ?? m?.max_tokens ?? DEFAULT_MAX_TOKENS;
			const { maxInput, maxOutput } = resolveTokenBudget(contextLen, requestedOutput);

			// Use configId when present so each model configuration stays distinct.
			const modelId = m.configId ? `${m.id}::${m.configId}` : m.id;
			const modelName = m.displayName || (m.configId ? `${m.id}::${m.configId}` : `${m.id}`);
			const detail = m.owned_by ? `${m.owned_by} (${EXTENSION_LABEL})` : EXTENSION_LABEL;
			const reasoningEffort = isReasoningEffortValue(m.reasoning_effort) ? m.reasoning_effort : undefined;
			const supportedEfforts = m.supportedReasoningEfforts;
			const showEffortPicker = (supportedEfforts && supportedEfforts.length > 1) || reasoningEffort !== undefined;
			// Tool calling defaults to true: most OpenAI-compatible endpoints support tools and
			// only report the negative case. `supportsTools === false` explicitly disables it.
			const toolCalling = m.supportsTools !== false;
			const imageInput = m?.vision ?? false;

			return {
				id: modelId,
				name: modelName,
				detail: detail,
				tooltip: buildModelTooltip({
					detail,
					contextLength: contextLen,
					maxOutput,
					toolCalling,
					imageInput,
				}),
				family: m.family ?? EXTENSION_LABEL,
				version: "1.0.0",
				maxInputTokens: maxInput,
				maxOutputTokens: maxOutput,
				isUserSelectable: true,
				isBYOK: true,
				...(showEffortPicker
					? {
							configurationSchema: createReasoningEffortConfigurationSchema(
								reasoningEffort ?? "medium",
								supportedEfforts
							),
						}
					: {}),
				capabilities: {
					toolCalling: toolCalling,
					imageInput: imageInput,
				},
			} satisfies ModelPickerChatInformation;
		});
	} else {
		// Fallback: Fetch models from API
		const apiKey = await ensureApiKey(options.silent, secrets);
		if (!apiKey) {
			if (options.silent) {
				return [];
			} else {
				throw new Error("未找到 API Key，请先在 Model Bridge 控制台中填写并保存。");
			}
		}

		const config = vscode.workspace.getConfiguration();
		const BASE_URL = config.get<string>("modelbridge.baseUrl", "");
		if (!BASE_URL || !BASE_URL.startsWith("http")) {
			throw new Error(`Base URL 配置无效，请填写以 http 开头的地址。`);
		}
		const cacheKey = `${BASE_URL}|${apiKey.slice(-8)}`;
		let models: HFModelItem[];
		if (modelsCache && modelsCache.key === cacheKey && Date.now() - modelsCache.at < MODELS_CACHE_TTL_MS) {
			models = modelsCache.models;
		} else {
			({ models } = await fetchModels(BASE_URL, apiKey));
			modelsCache = { key: cacheKey, at: Date.now(), models };
		}

		infos = models.flatMap((m) => {
			const providers = m?.providers ?? [];
			const modalities = m.architecture?.input_modalities ?? [];
			const vision = Array.isArray(modalities) && modalities.includes("image");

			// Build entries for all providers that support tool calling
			const toolProviders = providers.filter((p) => p.supports_tools === true);
			const entries: ModelPickerChatInformation[] = [];

			for (const p of toolProviders) {
				const contextLen = p?.context_length ?? DEFAULT_CONTEXT_LENGTH;
				const { maxInput, maxOutput } = resolveTokenBudget(contextLen, DEFAULT_MAX_TOKENS);
				const detail = p.provider ? `${p.provider} (${EXTENSION_LABEL})` : EXTENSION_LABEL;
				entries.push({
					id: `${m.id}:${p.provider}`,
					name: `${m.id}`,
					detail: detail,
					tooltip: detail,
					family: m.family ?? EXTENSION_LABEL,
					version: "1.0.0",
					maxInputTokens: maxInput,
					maxOutputTokens: maxOutput,
					isUserSelectable: true,
					isBYOK: true,
					capabilities: {
						toolCalling: true,
						imageInput: vision,
					},
				} satisfies LanguageModelChatInformation);
			}

			if (entries.length === 0) {
				const base = providers.length > 0 ? providers[0] : null;
				const contextLen = base?.context_length ?? DEFAULT_CONTEXT_LENGTH;
				const { maxInput, maxOutput } = resolveTokenBudget(contextLen, DEFAULT_MAX_TOKENS);
				entries.push({
					id: `${m.id}`,
					name: `${m.id}`,
					detail: EXTENSION_LABEL,
					tooltip: EXTENSION_LABEL,
					family: m.family ?? EXTENSION_LABEL,
					version: "1.0.0",
					maxInputTokens: maxInput,
					maxOutputTokens: maxOutput,
					isUserSelectable: true,
					isBYOK: true,
					capabilities: {
						toolCalling: true,
						imageInput: true,
					},
				} satisfies LanguageModelChatInformation);
			}

			return entries;
		});
	}

	logger.info("models.loaded", { count: infos.length, source: userModels && userModels.length > 0 ? "config" : "api" });
	return infos;
}

/**
 * Fetch the list of models and supplementary metadata from Provider.
 */
export async function fetchModels(
	baseUrl: string,
	apiKey: string,
	apiMode?: HFApiMode | string,
	customHeaders?: Record<string, string>
): Promise<{ models: HFModelItem[] }> {
	const normalizedApiMode = apiMode ?? "openai";
	if (normalizedApiMode === "gemini") {
		const models = await fetchGeminiModels(baseUrl, apiKey, customHeaders);
		return { models };
	} else if (normalizedApiMode === "ollama") {
		const models = await fetchOllamaModels(baseUrl, apiKey, customHeaders);
		return { models };
	}

	const modelsList = (async () => {
		const baseHeaders: Record<string, string> = {
			Authorization: `Bearer ${apiKey}`,
			"User-Agent": VersionManager.getUserAgent(),
		};
		const headers = customHeaders ? { ...baseHeaders, ...customHeaders } : baseHeaders;
		const resp = await fetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
			method: "GET",
			headers,
			signal: AbortSignal.timeout(MODELS_FETCH_TIMEOUT_MS),
		});
		if (!resp.ok) {
			let text = "";
			try {
				text = await resp.text();
			} catch (error) {
				console.error("[OAI Compatible Model Provider] Failed to read response text", error);
			}
			const err = new Error(
				`Failed to fetch OAI Compatible models: ${resp.status} ${resp.statusText}${text ? `\n${text}` : ""}`
			);
			console.error("[OAI Compatible Model Provider] Failed to fetch OAI Compatible models", err);
			throw err;
		}
		const parsed = (await resp.json()) as HFModelsResponse;
		return parsed.data ?? [];
	})();

	try {
		const models = await modelsList;
		return { models };
	} catch (err) {
		const errorObj = err instanceof Error ? err : new Error(String(err));
		console.error("[OAI Compatible Model Provider] Failed to fetch OAI Compatible models", err);
		logger.error("models.fetch.error", { baseUrl, error: errorObj.message });
		throw err;
	}
}

/**
 * Ensure an API key exists in SecretStorage, optionally prompting the user when not silent.
 * @param silent If true, do not prompt the user.
 * @param secrets vscode.SecretStorage
 */
async function ensureApiKey(silent: boolean, secrets: vscode.SecretStorage): Promise<string | undefined> {
	// Fall back to generic API key
	let apiKey = await secrets.get("modelbridge.apiKey");

	if (!apiKey && !silent) {
		const entered = await vscode.window.showInputBox({
			title: "Model Bridge API Key",
			prompt: "请输入你的 API Key",
			ignoreFocusOut: true,
			password: true,
		});
		if (entered && entered.trim()) {
			apiKey = entered.trim();
			await secrets.store("modelbridge.apiKey", apiKey);
		}
	}
	return apiKey;
}
