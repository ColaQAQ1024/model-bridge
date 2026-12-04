import * as assert from "assert";
import * as vscode from "vscode";
import { AnthropicApi } from "../anthropic/anthropicApi";
import { GeminiApi } from "../gemini/geminiApi";
import {
	createReasoningEffortConfigurationSchema,
	getConfiguredReasoningEffort,
	isReasoningEffortPickerEnabled,
	type ModelPickerChatInformation,
	REASONING_EFFORT_CONFIGURATION_SCHEMA,
} from "../modelConfiguration";
import { OllamaApi } from "../ollama/ollamaApi";
import { OpenaiApi } from "../openai/openaiApi";
import { OpenaiResponsesApi } from "../openai/openaiResponsesApi";
import { prepareLanguageModelChatInformation, resolveTokenBudget } from "../provideModel";
import { resetModelMetadataCache } from "../modelMetadata";
import type { HFModelItem } from "../types";

suite("modelConfiguration", () => {
	const deepSeekModel: HFModelItem = {
		id: "deepseek-v4-pro",
		displayName: "DeepSeek V4 Pro",
		owned_by: "deepseek",
		baseUrl: "https://api.deepseek.com",
		apiMode: "openai",
		context_length: 1_000_000,
		max_tokens: 384_000,
		reasoning_effort: "medium",
	};

	let originalFetch: typeof fetch;

	// These tests exercise the reasoning-default gate, so the models.dev catalog is replaced
	// with an empty one; otherwise live catalog data would change displayName and effort levels.
	suiteSetup(() => {
		originalFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
	});

	suiteTeardown(() => {
		globalThis.fetch = originalFetch;
		resetModelMetadataCache();
	});

	test("only enables the picker when the model has a reasoning effort default", () => {
		assert.strictEqual(isReasoningEffortPickerEnabled({ id: "m", owned_by: "p" }), false);
		assert.strictEqual(isReasoningEffortPickerEnabled({ id: "m", owned_by: "p", reasoning_effort: "" }), false);
		assert.strictEqual(isReasoningEffortPickerEnabled({ id: "m", owned_by: "p", reasoning_effort: "custom" }), false);
		assert.strictEqual(isReasoningEffortPickerEnabled({ id: "m", owned_by: "p", reasoning_effort: "high" }), true);
	});

	test("defines reasoning effort choices for provider configuration", () => {
		const schema = REASONING_EFFORT_CONFIGURATION_SCHEMA.properties.reasoningEffort;
		assert.strictEqual(schema.title, "推理强度");
		assert.strictEqual(schema.default, "medium");
		assert.deepStrictEqual(schema.enum, ["minimal", "low", "medium", "high", "xhigh", "max"]);
		assert.strictEqual(createReasoningEffortConfigurationSchema("high").properties.reasoningEffort.default, "high");
	});

	test("limits the effort picker to the levels the model supports", () => {
		const schema = createReasoningEffortConfigurationSchema("high", ["low", "high", "xhigh"]).properties
			.reasoningEffort;
		assert.deepStrictEqual(schema.enum, ["low", "high", "xhigh"]);
		assert.deepStrictEqual(schema.enumItemLabels, ["低", "高", "超高"]);
		assert.strictEqual(schema.default, "high");
	});

	test("falls back to the first supported level when the default is not supported", () => {
		const schema = createReasoningEffortConfigurationSchema("medium", ["low", "xhigh"]).properties.reasoningEffort;
		assert.strictEqual(schema.default, "low");
	});

	test("reads the selected reasoning effort from VS Code model configuration", () => {
		assert.strictEqual(getConfiguredReasoningEffort(undefined), "medium");
		assert.strictEqual(getConfiguredReasoningEffort(undefined, "low"), "low");
		assert.strictEqual(
			getConfiguredReasoningEffort({ modelConfiguration: { reasoningEffort: "high" } } as never),
			"high"
		);
		assert.strictEqual(getConfiguredReasoningEffort({ configuration: { reasoningEffort: "max" } } as never), "max");
		assert.strictEqual(
			getConfiguredReasoningEffort({ modelConfiguration: { reasoningEffort: "invalid" } } as never, "xhigh"),
			"xhigh"
		);
	});

	test("registers deepseek-v4-flash with reasoning effort metadata", async () => {
		const config = vscode.workspace.getConfiguration();
		const previousModels = config.get<unknown>("modelbridge.models", []);
		const cts = new vscode.CancellationTokenSource();
		const model: HFModelItem = { ...deepSeekModel, id: "deepseek-v4-flash", displayName: undefined };

		try {
			await config.update("modelbridge.models", [model], vscode.ConfigurationTarget.Global);

			const infos = await prepareLanguageModelChatInformation({ silent: true }, cts.token, {} as vscode.SecretStorage);
			const info = infos.find((item) => item.id === "deepseek-v4-flash") as ModelPickerChatInformation | undefined;

			assert.ok(info, "deepseek-v4-flash should be registered");
			assert.strictEqual(info.name, "deepseek-v4-flash");
			assert.strictEqual(info.detail, "deepseek (Model Bridge)");
			assert.strictEqual(info.isUserSelectable, true);
			assert.strictEqual(info.isBYOK, true);
			assert.deepStrictEqual(info.configurationSchema, createReasoningEffortConfigurationSchema("medium"));
		} finally {
			cts.dispose();
			await config.update("modelbridge.models", previousModels, vscode.ConfigurationTarget.Global);
		}
	});

	test("keeps a usable input budget when the output limit fills the context window", () => {
		// A model that advertises the same number for context and output used to leave
		// maxInputTokens at 1, which made every prompt exceed the context budget.
		const collision = resolveTokenBudget(4_194_304, 4_194_304);
		assert.ok(collision.maxInput > 1_000_000, `expected a large input budget, got ${collision.maxInput}`);
		assert.strictEqual(collision.maxInput + collision.maxOutput, 4_194_304);
	});

	test("preserves a context and output split that already leaves room", () => {
		assert.deepStrictEqual(resolveTokenBudget(1_000_000, 384_000), {
			maxInput: 616_000,
			maxOutput: 384_000,
		});
		assert.deepStrictEqual(resolveTokenBudget(1_048_576, 65_536), {
			maxInput: 983_040,
			maxOutput: 65_536,
		});
	});

	test("guards against unusable context and output values", () => {
		const tiny = resolveTokenBudget(512, 4096);
		assert.ok(tiny.maxInput >= 1, "input budget must stay positive");
		assert.ok(tiny.maxOutput >= 1, "output budget must stay positive");
		assert.strictEqual(tiny.maxInput + tiny.maxOutput, 512);

		const zero = resolveTokenBudget(0, 0);
		assert.strictEqual(zero.maxInput, 1);
		assert.strictEqual(zero.maxOutput, 1);
	});

	test("applies the guarded budget to registered models", async () => {
		const config = vscode.workspace.getConfiguration();
		const previousModels = config.get<unknown>("modelbridge.models", []);
		const cts = new vscode.CancellationTokenSource();
		const model: HFModelItem = {
			...deepSeekModel,
			id: "output-eats-context",
			context_length: 200_000,
			max_completion_tokens: 200_000,
		};

		try {
			await config.update("modelbridge.models", [model], vscode.ConfigurationTarget.Global);

			const infos = await prepareLanguageModelChatInformation({ silent: true }, cts.token, {} as vscode.SecretStorage);
			const info = infos.find((item) => item.id === "output-eats-context");

			assert.ok(info, "output-eats-context should be registered");
			assert.ok(info.maxInputTokens > 1, `expected a usable input budget, got ${info.maxInputTokens}`);
			assert.strictEqual(info.maxInputTokens + info.maxOutputTokens, 200_000);
		} finally {
			cts.dispose();
			await config.update("modelbridge.models", previousModels, vscode.ConfigurationTarget.Global);
		}
	});

	test("does not register reasoning effort metadata when the default is empty", async () => {
		const config = vscode.workspace.getConfiguration();
		const previousModels = config.get<unknown>("modelbridge.models", []);
		const cts = new vscode.CancellationTokenSource();
		const model: HFModelItem = {
			...deepSeekModel,
			id: "deepseek-v4-flash",
			displayName: undefined,
			reasoning_effort: undefined,
		};

		try {
			await config.update("modelbridge.models", [model], vscode.ConfigurationTarget.Global);

			const infos = await prepareLanguageModelChatInformation({ silent: true }, cts.token, {} as vscode.SecretStorage);
			const info = infos.find((item) => item.id === "deepseek-v4-flash") as ModelPickerChatInformation | undefined;

			assert.ok(info, "deepseek-v4-flash should be registered");
			assert.strictEqual(info.configurationSchema, undefined);
		} finally {
			cts.dispose();
			await config.update("modelbridge.models", previousModels, vscode.ConfigurationTarget.Global);
		}
	});

	test("applies selected reasoning effort to OpenAI-compatible chat requests", () => {
		const requestBody = new OpenaiApi("deepseek-v4-pro").prepareRequestBody(
			{ model: "deepseek-v4-pro", messages: [], stream: true },
			deepSeekModel,
			{ modelConfiguration: { reasoningEffort: "high" } } as never
		);

		assert.strictEqual(requestBody.reasoning_effort, "high");
	});

	test("falls back to the configured default reasoning effort when Copilot has no temporary override", () => {
		const requestBody = new OpenaiApi("deepseek-v4-pro").prepareRequestBody(
			{ model: "deepseek-v4-pro", messages: [], stream: true },
			{ ...deepSeekModel, reasoning_effort: "low" },
			undefined
		);

		assert.strictEqual(requestBody.reasoning_effort, "low");
	});

	test("applies selected reasoning effort to OpenAI Responses requests", () => {
		const requestBody = new OpenaiResponsesApi("deepseek-v4-pro").prepareRequestBody(
			{ model: "deepseek-v4-pro", input: [], stream: true },
			{ ...deepSeekModel, apiMode: "openai-responses" },
			{ modelConfiguration: { reasoningEffort: "max" } } as never
		);

		assert.deepStrictEqual(requestBody.reasoning, { effort: "max" });
	});

	test("maps reasoning effort to Anthropic output_config for effort-capable models", () => {
		const body = new AnthropicApi("claude-haiku-5.5").prepareRequestBody(
			{ model: "claude-haiku-5.5", messages: [], max_tokens: 1024, stream: true },
			{ ...deepSeekModel, apiMode: "anthropic", reasoning_effort: "high" },
			{ modelConfiguration: { reasoningEffort: "xhigh" } } as never
		);

		assert.deepStrictEqual(body.output_config, { effort: "xhigh" });
	});

	test("maps the minimal effort level to low for Anthropic, which has no minimal level", () => {
		const body = new AnthropicApi("claude").prepareRequestBody(
			{ model: "claude", messages: [], max_tokens: 1024, stream: true },
			{ ...deepSeekModel, apiMode: "anthropic" },
			{ modelConfiguration: { reasoningEffort: "minimal" } } as never
		);

		assert.deepStrictEqual(body.output_config, { effort: "low" });
	});

	test("omits Anthropic output_config when the model has no effort control", () => {
		const body = new AnthropicApi("claude").prepareRequestBody(
			{ model: "claude", messages: [], max_tokens: 1024, stream: true },
			{ id: "claude", owned_by: "anthropic", apiMode: "anthropic" },
			{ modelConfiguration: { reasoningEffort: "high" } } as never
		);

		assert.strictEqual(body.output_config, undefined);
	});

	test("keeps the picker out of unsupported native API request bodies", () => {
		const options = { modelConfiguration: { reasoningEffort: "high" } } as never;
		const anthropicBody = new AnthropicApi("claude").prepareRequestBody(
			{ model: "claude", messages: [], max_tokens: 1024, stream: true },
			{ ...deepSeekModel, apiMode: "anthropic" },
			options
		) as unknown as Record<string, unknown>;
		const ollamaBody = new OllamaApi("qwen3").prepareRequestBody(
			{ model: "qwen3", messages: [], stream: true },
			{ ...deepSeekModel, apiMode: "ollama" },
			options
		) as unknown as Record<string, unknown>;
		const geminiBody = new GeminiApi("gemini").prepareRequestBody(
			{ contents: [] },
			{ ...deepSeekModel, apiMode: "gemini" },
			options
		) as Record<string, unknown>;

		assert.strictEqual(anthropicBody.reasoning_effort, undefined);
		assert.strictEqual(anthropicBody.thinking, undefined);
		assert.strictEqual(ollamaBody.reasoning_effort, undefined);
		assert.strictEqual(ollamaBody.think, undefined);
		assert.strictEqual(geminiBody.reasoning_effort, undefined);
		assert.strictEqual(geminiBody.thinkingConfig, undefined);
	});
});
