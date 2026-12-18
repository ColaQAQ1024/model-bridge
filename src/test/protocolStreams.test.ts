import * as assert from "assert";
import * as vscode from "vscode";
import { AnthropicApi } from "../anthropic/anthropicApi";
import { OpenaiResponsesApi } from "../openai/openaiResponsesApi";
import { createConversationId, createPromptCacheKey, withSessionIdHeader } from "../promptCacheKey";
import { CustomDataPartMimeTypes } from "../types";
import { convertToolsToOpenAI, getRetryAfterMs } from "../utils";

function streamFromSse(payload: string): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode(payload));
			controller.close();
		},
	});
}

function createToken(): vscode.CancellationToken {
	return { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) } as never;
}

function createProgress(): { parts: unknown[]; progress: vscode.Progress<vscode.LanguageModelResponsePart2> } {
	const parts: unknown[] = [];
	return { parts, progress: { report: (part) => parts.push(part) } };
}

function findUsage(parts: unknown[]): Record<string, unknown> | undefined {
	for (const part of parts) {
		if (part instanceof vscode.LanguageModelDataPart && part.mimeType === CustomDataPartMimeTypes.Usage) {
			return JSON.parse(new TextDecoder().decode(part.data)) as Record<string, unknown>;
		}
	}
	return undefined;
}

suite("OpenAI Responses stream parsing", () => {
	test("an empty function_call_arguments.done does not erase streamed deltas", async () => {
		const api = new OpenaiResponsesApi("gpt-test");
		const sse = [
			`data: ${JSON.stringify({ type: "response.output_item.added", output_index: 0, item: { type: "function_call", call_id: "call_1", name: "read_file" } })}`,
			`data: ${JSON.stringify({ type: "response.function_call_arguments.delta", output_index: 0, delta: '{"path":"a.txt"}' })}`,
			`data: ${JSON.stringify({ type: "response.function_call_arguments.done", output_index: 0, arguments: "" })}`,
			"",
		].join("\n");
		const { parts, progress } = createProgress();

		await api.processStreamingResponse(streamFromSse(sse), progress, createToken());

		const toolCall = parts.find((p) => p instanceof vscode.LanguageModelToolCallPart) as
			| vscode.LanguageModelToolCallPart
			| undefined;
		assert.ok(toolCall, "the tool call should still be emitted");
		assert.deepStrictEqual(toolCall.input, { path: "a.txt" });
	});

	test("captures usage from a truncated response.incomplete terminal event", async () => {
		const api = new OpenaiResponsesApi("gpt-test");
		const sse = [
			`data: ${JSON.stringify({ type: "response.output_text.delta", delta: "hi" })}`,
			`data: ${JSON.stringify({
				type: "response.incomplete",
				response: { usage: { input_tokens: 100, output_tokens: 5, input_tokens_details: { cached_tokens: 80 } } },
			})}`,
			"",
		].join("\n");
		const { parts, progress } = createProgress();

		await api.processStreamingResponse(streamFromSse(sse), progress, createToken());

		const usage = findUsage(parts);
		assert.ok(usage, "usage should be reported");
		assert.strictEqual(usage.prompt_tokens, 100);
		assert.strictEqual(usage.completion_tokens, 5);
		assert.deepStrictEqual(usage.prompt_tokens_details, { cached_tokens: 80 });
	});

	test("joins every system message into instructions", () => {
		const api = new OpenaiResponsesApi("gpt-test");
		const messages = [
			{ role: 3, content: [new vscode.LanguageModelTextPart("system one")] },
			{ role: 3, content: [new vscode.LanguageModelTextPart("system two")] },
		] as never;

		api.convertMessages(messages, { includeReasoningInRequest: false });
		const body = api.prepareRequestBody({ model: "gpt-test", input: [], stream: true }, undefined, undefined);

		assert.strictEqual(body.instructions, "system one\n\nsystem two");
	});

	test("generates deterministic item ids for identical input", () => {
		// LanguageModelChatMessageRole: User = 1, Assistant = 2; other numbers map to system.
		const messages = [
			{ role: 1, content: [new vscode.LanguageModelTextPart("hello")] },
			{
				role: 2,
				content: [
					new vscode.LanguageModelTextPart("answer"),
					new vscode.LanguageModelToolCallPart("call_x", "read_file", { path: "a.txt" }),
				],
			},
		] as never;
		const first = new OpenaiResponsesApi("gpt-test").convertMessages(messages, { includeReasoningInRequest: false });
		const second = new OpenaiResponsesApi("gpt-test").convertMessages(messages, { includeReasoningInRequest: false });

		assert.deepStrictEqual(
			first.map((item) => (item as { id?: string }).id),
			second.map((item) => (item as { id?: string }).id)
		);
	});
});

suite("Anthropic stream parsing", () => {
	test("keeps prompt and cache counts from message_start when message_delta only reports output", async () => {
		const api = new AnthropicApi("claude-test");
		const sse = [
			`data: ${JSON.stringify({
				type: "message_start",
				message: {
					id: "msg_1",
					type: "message",
					role: "assistant",
					content: [],
					model: "claude-test",
					usage: { input_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 50, output_tokens: 1 },
				},
			})}`,
			`data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hi" } })}`,
			`data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 12 } })}`,
			`data: ${JSON.stringify({ type: "message_stop" })}`,
			"",
		].join("\n");
		const { parts, progress } = createProgress();

		await api.processStreamingResponse(streamFromSse(sse), progress, createToken());

		const usage = findUsage(parts);
		assert.ok(usage, "usage should be reported");
		assert.strictEqual(usage.prompt_tokens, 100);
		assert.strictEqual(usage.completion_tokens, 12);
		assert.deepStrictEqual(usage.prompt_tokens_details, { cached_tokens: 50 });
	});

	test("joins multiple system messages", () => {
		const api = new AnthropicApi("claude-test");
		const messages = [
			{ role: 3, content: [new vscode.LanguageModelTextPart("system one")] },
			{ role: 3, content: [new vscode.LanguageModelTextPart("system two")] },
		] as never;

		api.convertMessages(messages, { includeReasoningInRequest: false });
		const body = api.prepareRequestBody({ model: "claude-test", messages: [], stream: true }, undefined, undefined);

		assert.strictEqual((body.system as Array<{ text: string }>)[0].text, "system one\n\nsystem two");
	});
});

suite("prompt cache key and retry helpers", () => {
	test("uses one stable key per conversation and different keys across conversations", () => {
		const first = [{ role: 1, content: [new vscode.LanguageModelTextPart("first question")] }] as never;
		const laterTurn = [
			...first,
			{ role: 2, content: [new vscode.LanguageModelTextPart("answer")] },
			{ role: 1, content: [new vscode.LanguageModelTextPart("follow-up")] },
		] as never;
		const other = [{ role: 1, content: [new vscode.LanguageModelTextPart("another chat")] }] as never;

		const a = createPromptCacheKey("gpt-test", first);
		const b = createPromptCacheKey("gpt-test", laterTurn);
		const c = createPromptCacheKey("gpt-test", other);

		assert.strictEqual(a, b);
		assert.notStrictEqual(a, c);
		assert.match(a, /^modelbridge-gpt-test-[0-9a-f]{16}$/);
	});

	test("prefers the host conversation id when present", () => {
		const messages = [{ role: 1, content: [new vscode.LanguageModelTextPart("hello")] }] as never;
		const withId = createPromptCacheKey("gpt-test", messages, {
			modelOptions: { _conversationId: "conv-1" },
		} as never);
		const withSameId = createPromptCacheKey("gpt-test", messages, {
			modelOptions: { _conversationId: "conv-1" },
		} as never);
		const withOtherId = createPromptCacheKey("gpt-test", messages, {
			modelOptions: { _conversationId: "conv-2" },
		} as never);

		assert.strictEqual(withId, withSameId);
		assert.notStrictEqual(withId, withOtherId);
	});

	test("sorts tool definitions so the prefix stays stable", () => {
		const options = {
			tools: [
				{ name: "zebra", description: "", inputSchema: {} },
				{ name: "alpha", description: "", inputSchema: {} },
			],
			toolMode: vscode.LanguageModelChatToolMode.Auto,
		} as never;
		const { tools } = convertToolsToOpenAI(options);

		assert.deepStrictEqual(
			tools?.map((t) => t.function.name),
			["alpha", "zebra"]
		);
	});

	test("derives the session header from the same conversation id as the cache key", () => {
		const messages = [{ role: 1, content: [new vscode.LanguageModelTextPart("hello")] }] as never;
		const headers = withSessionIdHeader({ Authorization: "Bearer k" }, createConversationId("gpt-test", messages));

		assert.strictEqual(headers.session_id, createPromptCacheKey("gpt-test", messages));
		assert.strictEqual(headers.Authorization, "Bearer k");
	});

	test("does not override an explicit session header in any casing", () => {
		const snake = withSessionIdHeader({ Session_Id: "custom" }, "generated");
		const hyphen = withSessionIdHeader({ "session-id": "custom" }, "generated");

		assert.strictEqual(snake.Session_Id, "custom");
		assert.strictEqual(snake.session_id, undefined);
		assert.strictEqual(hyphen["session-id"], "custom");
		assert.strictEqual(hyphen.session_id, undefined);
	});

	test("parses Retry-After forms", () => {
		assert.strictEqual(getRetryAfterMs(new Headers({ "retry-after-ms": "250" })), 250);
		assert.strictEqual(getRetryAfterMs(new Headers({ "retry-after": "3" })), 3000);
		assert.strictEqual(getRetryAfterMs(new Headers({})), undefined);
	});
});
