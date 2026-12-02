import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import { TokenizerManager } from "../tokenizer/tokenizerManager";
import { TokenRateTracker } from "../tokenRate";
import { RATE_HISTORY_CAPACITY, TokenRateHistory, tokenRateHistory } from "../tokenRateHistory";
import { renderRateChartDataUri, RATE_CHART_WINDOW_MS } from "../tokenRateChart";
import { refreshStatusTooltip, updateContextStatusBar } from "../statusBar";

suite("TokenRateTracker", () => {
	suiteSetup(() => {
		TokenizerManager.setExtensionPath(path.resolve(__dirname, "..", ".."));
	});

	function createStatusBar(): vscode.StatusBarItem {
		return { text: "", tooltip: "", backgroundColor: undefined } as unknown as vscode.StatusBarItem;
	}

	test("keeps the final rate in the status bar after the response finishes", async () => {
		const item = createStatusBar();
		const tracker = new TokenRateTracker(item);

		tracker.record("hello world, this is streamed output");
		await new Promise((resolve) => setTimeout(resolve, 600));
		await tracker.finish();

		assert.match(item.text, /tok\/s$/);
		await new Promise((resolve) => setTimeout(resolve, 4200));
		assert.match(item.text, /tok\/s$/, "the rate should stay visible instead of reverting");
	});

	test("does not touch the status bar when no output was streamed", async () => {
		const item = createStatusBar();
		item.text = "before";
		const tracker = new TokenRateTracker(item);

		await tracker.finish();

		assert.strictEqual(item.text, "before");
	});
});

suite("status bar rate display", () => {
	suiteSetup(() => {
		TokenizerManager.setExtensionPath(path.resolve(__dirname, "..", ".."));
	});

	test("shows the latest rate in the text and a line chart in the hover card", async () => {
		tokenRateHistory.push({ at: Date.now() - 2000, tokensPerSecond: 10 });
		tokenRateHistory.push({ at: Date.now() - 1000, tokensPerSecond: 40 });
		const item = {
			text: "",
			tooltip: undefined,
			backgroundColor: undefined,
			show: () => undefined,
		} as unknown as vscode.StatusBarItem;
		const model = { maxInputTokens: 1000, maxOutputTokens: 1000 } as vscode.LanguageModelChatInformation;

		await updateContextStatusBar([], undefined, model, item, { includeReasoningInRequest: false });

		assert.strictEqual(item.text, "$(pulse) 40.0 tok/s");
		const tooltip = (item.tooltip as vscode.MarkdownString).value;
		assert.match(tooltip, /生成速率\*\* 40\.0 tok\/s/);
		assert.match(tooltip, /!\[[^\]]*\]\(data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+\)/, "the hover card should embed an SVG chart image");
	});

	test("does not rewrite an unchanged hover card, which would make the open hover flicker", async () => {
		let tooltip = new vscode.MarkdownString("", true);
		let writes = 0;
		const item = {
			text: "",
			backgroundColor: undefined,
			show: () => undefined,
		} as unknown as vscode.StatusBarItem;
		Object.defineProperty(item, "tooltip", {
			get: () => tooltip,
			set: (value: vscode.MarkdownString) => {
				writes++;
				tooltip = value;
			},
		});
		const model = { maxInputTokens: 1000, maxOutputTokens: 1000 } as vscode.LanguageModelChatInformation;

		await updateContextStatusBar([], undefined, model, item, { includeReasoningInRequest: false });
		assert.strictEqual(writes, 1);

		tokenRateHistory.push({ at: Date.now(), tokensPerSecond: 12 });
		refreshStatusTooltip();
		assert.strictEqual(writes, 2, "a new sample should still refresh the card once on request");

		refreshStatusTooltip();
		assert.strictEqual(writes, 2, "an identical card should not be written again");
	});
});

suite("TokenRateHistory", () => {
	test("returns only samples at or after the requested time", () => {
		const history = new TokenRateHistory();
		history.push({ at: 1000, tokensPerSecond: 10 });
		history.push({ at: 2000, tokensPerSecond: 20 });
		history.push({ at: 3000, tokensPerSecond: 30 });

		assert.deepStrictEqual(
			history.since(2000).map((s) => s.tokensPerSecond),
			[20, 30]
		);
		assert.deepStrictEqual(history.since(5000), []);
	});

	test("keeps only the most recent samples once capacity is exceeded", () => {
		const history = new TokenRateHistory();
		for (let i = 0; i < RATE_HISTORY_CAPACITY + 5; i++) {
			history.push({ at: i, tokensPerSecond: i });
		}

		const all = history.since(0);
		assert.strictEqual(all.length, RATE_HISTORY_CAPACITY);
		assert.strictEqual(all[0].at, 5, "the oldest five samples should have been dropped");
		assert.strictEqual(history.latest?.at, RATE_HISTORY_CAPACITY + 4);
	});

	test("notifies subscribers of each new sample and stops after unsubscribing", () => {
		const history = new TokenRateHistory();
		const seen: number[] = [];
		const unsubscribe = history.onDidPush((s) => seen.push(s.tokensPerSecond));

		history.push({ at: 1, tokensPerSecond: 7 });
		unsubscribe();
		history.push({ at: 2, tokensPerSecond: 8 });

		assert.deepStrictEqual(seen, [7]);
	});
});

suite("renderRateChartDataUri", () => {
	function decode(uri: string): string {
		return Buffer.from(uri.split(",")[1], "base64").toString("utf8");
	}

	test("draws a polyline scaled to the window and keeps the newest point", () => {
		const now = 10 * RATE_CHART_WINDOW_MS;
		const uri = renderRateChartDataUri(
			[
				{ at: now - 6_000, tokensPerSecond: 5 },
				{ at: now - 3_000, tokensPerSecond: 20 },
				{ at: now - 1_000, tokensPerSecond: 10 },
			],
			now
		);

		assert.match(uri, /^data:image\/svg\+xml;base64,/);
		const svg = decode(uri);
		assert.match(svg, /<path d="M[\d.]+ [\d.]+ L/, "the series should be drawn as a line");
		assert.match(svg, /stroke="#3794ff"/);
		assert.strictEqual(svg.match(/<circle /g)?.length, 1, "the newest point gets a marker");
	});

	test("breaks the line across long idle gaps instead of bridging them", () => {
		const now = 10 * RATE_CHART_WINDOW_MS;
		const svg = decode(
			renderRateChartDataUri(
				[
					{ at: now - 40_000, tokensPerSecond: 5 },
					{ at: now - 36_000, tokensPerSecond: 6 },
					{ at: now - 1_000, tokensPerSecond: 10 },
				],
				now
			)
		);

		assert.strictEqual(svg.match(/stroke="#3794ff"/g)?.length, 1, "only the two close samples form a line");
	});

	test("returns an empty string without samples in the window", () => {
		const now = 10 * RATE_CHART_WINDOW_MS;
		assert.strictEqual(renderRateChartDataUri([], now), "");
		assert.strictEqual(
			renderRateChartDataUri([{ at: now - RATE_CHART_WINDOW_MS - 1, tokensPerSecond: 5 }], now),
			""
		);
	});

	test("renders a single sample as a dot instead of a line", () => {
		const now = 5 * RATE_CHART_WINDOW_MS;
		const svg = decode(renderRateChartDataUri([{ at: now, tokensPerSecond: 12 }], now));
		assert.match(svg, /<circle /);
		assert.doesNotMatch(svg, /<path d="M/);
	});
});
