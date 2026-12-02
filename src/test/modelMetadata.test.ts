import * as assert from "assert";
import { fillMissingModelMetadata, lookupModelMetadata, resetModelMetadataCache } from "../modelMetadata";

suite("modelMetadata id matching", () => {
	const catalog = {
		anthropic: {
			models: {
				"anthropic/claude-haiku-5-5": {
					id: "anthropic/claude-haiku-5-5",
					name: "Claude Haiku 5.5",
					reasoning: true,
					reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }],
					limit: { context: 1000000, output: 128000 },
				},
			},
		},
	};

	let originalFetch: typeof fetch;

	suiteSetup(() => {
		originalFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(JSON.stringify(catalog), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
	});

	suiteTeardown(() => {
		globalThis.fetch = originalFetch;
		resetModelMetadataCache();
	});

	test("matches a provider-native dotted id to the catalog's hyphenated entry", async () => {
		const meta = await lookupModelMetadata("claude-haiku-5.5");
		assert.strictEqual(meta?.displayName, "Claude Haiku 5.5");
		assert.deepStrictEqual(meta?.reasoningEfforts, ["low", "medium", "high"]);
	});

	test("still matches the vendor-prefixed catalog id", async () => {
		const meta = await lookupModelMetadata("anthropic/claude-haiku-5-5");
		assert.strictEqual(meta?.contextLength, 1000000);
	});

	test("returns undefined for an unknown model", async () => {
		assert.strictEqual(await lookupModelMetadata("no-such-model"), undefined);
	});

	test("fills unset model fields from the catalog without overriding user-set values", async () => {
		const filled = await fillMissingModelMetadata({
			id: "claude-haiku-5.5",
			owned_by: "Own",
			context_length: 200000,
		});
		assert.deepStrictEqual(filled.supportedReasoningEfforts, ["low", "medium", "high"]);
		assert.strictEqual(filled.context_length, 200000, "user-set context_length must win over the catalog");
	});
});
