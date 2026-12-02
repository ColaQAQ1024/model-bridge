import * as vscode from "vscode";
import { LanguageModelChatInformation, LanguageModelChatRequestMessage, LanguageModelChatTool } from "vscode";
import { countMessageTokens, countToolTokens } from "./provideToken";
import { RATE_CHART_WINDOW_MS, renderRateChartDataUri } from "./tokenRateChart";
import { RateSample, tokenRateHistory } from "./tokenRateHistory";

/** Window of recent samples shown as a chart in the status bar tooltip. */
const RATE_TOOLTIP_WINDOW_MS = RATE_CHART_WINDOW_MS;

interface ContextUsage {
	totalTokenCount: number;
	messagesTokens: number;
	toolTokens: number;
	maxTokens: number;
	progressBar: string;
}

/** Last context usage, kept so the hover card can be redrawn with the newest rate samples. */
let lastUsage: { item: vscode.StatusBarItem; usage: ContextUsage } | undefined;

/**
 * Build the hover card: context usage, plus recent generation speed drawn as a line chart.
 * The chart is an inline SVG data URI, so it renders as a normal image without any HTML support.
 */
function buildStatusTooltip(usage: ContextUsage, recent: readonly RateSample[]): vscode.MarkdownString {
	const { totalTokenCount, messagesTokens, toolTokens, maxTokens, progressBar } = usage;
	const md = new vscode.MarkdownString("", true);
	md.appendMarkdown(
		`**Token 用量** ${formatTokenCount(totalTokenCount)} / ${formatTokenCount(maxTokens)}  \n${progressBar}  \n`
	);
	md.appendMarkdown(
		`- 消息：${formatTokenCount(messagesTokens)}（${Math.min((messagesTokens / maxTokens) * 100, 100).toFixed(1)}%）  \n`
	);
	md.appendMarkdown(
		`- 工具：${formatTokenCount(toolTokens)}（${Math.min((toolTokens / maxTokens) * 100, 100).toFixed(1)}%）\n\n`
	);

	const latest = recent.at(-1);
	if (latest) {
		const peak = Math.max(...recent.map((s) => s.tokensPerSecond));
		md.appendMarkdown(`---\n\n**生成速率** ${latest.tokensPerSecond.toFixed(1)} tok/s  \n`);
		md.appendMarkdown(`峰值 ${peak.toFixed(1)} tok/s · 最近 5 分钟  \n\n`);
		// Anchor the chart to the newest sample so the same samples always render the same card.
		const chart = renderRateChartDataUri(recent, latest.at);
		if (chart) {
			md.appendMarkdown(`![最近五分钟生成速率](${chart})\n\n`);
		}
	}
	md.appendMarkdown(`点击打开配置界面`);
	return md;
}

export function initStatusBar(context: vscode.ExtensionContext): vscode.StatusBarItem {
	// Create status bar item for token count display
	const tokenCountStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	tokenCountStatusBarItem.name = "Token 计数";
	tokenCountStatusBarItem.text = "$(symbol-numeric) 就绪";
	tokenCountStatusBarItem.tooltip = "Token 用量与生成速率 - 点击打开配置界面";
	tokenCountStatusBarItem.command = "modelbridge.openConfig";
	context.subscriptions.push(tokenCountStatusBarItem);
	// Show the status bar item initially
	tokenCountStatusBarItem.show();
	return tokenCountStatusBarItem;
}

/**
 * Assign the hover card only when its markdown actually changed. VS Code recreates a status bar
 * hover whenever the tooltip value differs, which tears down the open card, so writing an
 * identical card on every sample would make the hover flicker.
 */
function setStatusTooltip(item: vscode.StatusBarItem, tooltip: vscode.MarkdownString): void {
	const current = item.tooltip;
	if (current instanceof vscode.MarkdownString && current.value === tooltip.value) {
		return;
	}
	item.tooltip = tooltip;
}

/**
 * Redraw the hover card of the last updated item from the newest samples. Call it when a
 * response starts or finishes: refreshing per sample would recreate the hover card mid-hover.
 */
export function refreshStatusTooltip(): void {
	if (!lastUsage) {
		return;
	}
	const { item, usage } = lastUsage;
	setStatusTooltip(item, buildStatusTooltip(usage, tokenRateHistory.since(Date.now() - RATE_TOOLTIP_WINDOW_MS)));
}

/**
 * Format number to thousands (K, M, B) format
 * @param value The number to format
 * @returns Formatted string (e.g., "2.3K", "168.0K")
 */
export function formatTokenCount(value: number): string {
	if (value >= 1_000_000_000) {
		return (value / 1_000_000_000).toFixed(1) + "B";
	} else if (value >= 1_000_000) {
		return (value / 1_000_000).toFixed(1) + "M";
	} else if (value >= 1_000) {
		return (value / 1_000).toFixed(1) + "K";
	}
	return value.toLocaleString();
}

/**
 * Create a visual progress bar showing token usage
 * @param usedTokens Tokens used
 * @param maxTokens Maximum tokens available
 * @returns Progress bar string (e.g., "▆ 75.2%")
 */
export function createProgressBar(usedTokens: number, maxTokens: number): string {
	const blocks = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
	const usagePercentage = Math.min((usedTokens / maxTokens) * 100, 100);
	const blockIndex = Math.min(Math.floor((usagePercentage / 100) * blocks.length), blocks.length - 1);

	return `${blocks[blockIndex]} ${usagePercentage.toFixed(1)}%`;
}

/**
 * Update the status bar with token usage information
 * @param messages The chat messages to count tokens for
 * @param tools Optional tool definitions to count tokens for
 * @param model The language model information
 * @param statusBarItem The status bar item to update
 * @param modelConfig Configuration including reasoning settings
 */
export async function updateContextStatusBar(
	messages: readonly LanguageModelChatRequestMessage[],
	tools: readonly LanguageModelChatTool[] | undefined,
	model: LanguageModelChatInformation,
	statusBarItem: vscode.StatusBarItem,
	modelConfig: { includeReasoningInRequest: boolean }
): Promise<void> {
	// Calculate tokens for all messages in parallel
	const tokenCountPromises = messages.map((message) => countMessageTokens(message, modelConfig));

	const tokenCounts = await Promise.all(tokenCountPromises);
	const messagesTokens = tokenCounts.reduce((sum, count) => sum + count, 0);

	// Calculate tool definition tokens
	let toolTokens = 0;
	if (tools && tools.length > 0) {
		toolTokens = await countToolTokens(tools);
	}

	// Total tokens: messages + tool definitions + reserved output
	const totalTokenCount = messagesTokens + toolTokens;
	const maxTokens = model.maxInputTokens + model.maxOutputTokens;

	// Create visual progress bar with single progressive block
	const progressBar = createProgressBar(totalTokenCount, maxTokens);
	const displayText = `$(symbol-parameter) ${progressBar}`;
	const latest = tokenRateHistory.latest;
	statusBarItem.text = latest ? `$(pulse) ${latest.tokensPerSecond.toFixed(1)} tok/s` : displayText;
	const usage: ContextUsage = { totalTokenCount, messagesTokens, toolTokens, maxTokens, progressBar };
	lastUsage = { item: statusBarItem, usage };
	setStatusTooltip(
		statusBarItem,
		buildStatusTooltip(usage, tokenRateHistory.since(Date.now() - RATE_TOOLTIP_WINDOW_MS))
	);

	// Add color coding based on token usage
	const usagePercentage = (totalTokenCount / maxTokens) * 100;
	if (usagePercentage >= 90) {
		statusBarItem.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
	} else if (usagePercentage >= 70) {
		statusBarItem.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
	} else {
		statusBarItem.backgroundColor = undefined;
	}

	statusBarItem.show();
}
