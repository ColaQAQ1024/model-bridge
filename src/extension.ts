import * as vscode from "vscode";
import { HuggingFaceChatModelProvider } from "./provider";
import type { HFModelItem } from "./types";
import { initStatusBar } from "./statusBar";
import { ConfigViewPanel } from "./views/configView";
import { logger } from "./logger";
import { invalidateModelsCache } from "./provideModel";
import { normalizeUserModels } from "./utils";
import { abortCommitGeneration, generateCommitMsg } from "./gitCommit/commitMessageGenerator";
import { TokenizerManager } from "./tokenizer/tokenizerManager";

export function activate(context: vscode.ExtensionContext) {
	// Initialize logger
	logger.init();

	// Initialize TokenizerManager with extension path
	TokenizerManager.initialize(context.extensionPath);

	const tokenCountStatusBarItem: vscode.StatusBarItem = initStatusBar(context);
	const provider = new HuggingFaceChatModelProvider(context.secrets, tokenCountStatusBarItem);
	// Register the provider under the vendor id used in package.json
	vscode.lm.registerLanguageModelChatProvider("modelbridge", provider);

	// Management command to configure API key
	context.subscriptions.push(
		vscode.commands.registerCommand("modelbridge.setApikey", async () => {
			const existing = await context.secrets.get("modelbridge.apiKey");
			const apiKey = await vscode.window.showInputBox({
				title: "Model Bridge API Key",
				prompt: existing ? "更新你的 Model Bridge API Key" : "输入你的 Model Bridge API Key",
				ignoreFocusOut: true,
				password: true,
				value: existing ?? "",
			});
			if (apiKey === undefined) {
				return; // user canceled
			}
			if (!apiKey.trim()) {
				await context.secrets.delete("modelbridge.apiKey");
				vscode.window.showInformationMessage("API Key 已清除。");
				return;
			}
			await context.secrets.store("modelbridge.apiKey", apiKey.trim());
			vscode.window.showInformationMessage("API Key 已保存。");
		})
	);

	// Management command to configure provider-specific API keys
	context.subscriptions.push(
		vscode.commands.registerCommand("modelbridge.setProviderApikey", async () => {
			// Get provider list from configuration
			const config = vscode.workspace.getConfiguration();
			const userModels = normalizeUserModels(config.get<HFModelItem[]>("modelbridge.models", []));

			// Extract unique providers (case-insensitive)
			const providers = Array.from(
				new Set(userModels.map((m) => m.owned_by.toLowerCase()).filter((p) => p && p.trim() !== ""))
			).sort();

			if (providers.length === 0) {
				vscode.window.showErrorMessage("尚未配置任何服务商，请先在 Model Bridge 控制台中添加。");
				return;
			}

			// Let user select provider
			const selectedProvider = await vscode.window.showQuickPick(providers, {
				title: "选择服务商",
				placeHolder: "选择要配置 API Key 的服务商",
			});

			if (!selectedProvider) {
				return; // user canceled
			}

			// Get existing API key for selected provider
			const providerKey = `modelbridge.apiKey.${selectedProvider}`;
			const existing = await context.secrets.get(providerKey);

			// Prompt for API key
			const apiKey = await vscode.window.showInputBox({
				title: `${selectedProvider} 的 API Key`,
				prompt: existing ? `更新 ${selectedProvider} 的 API Key` : `输入 ${selectedProvider} 的 API Key`,
				ignoreFocusOut: true,
				password: true,
				value: existing ?? "",
			});

			if (apiKey === undefined) {
				return; // user canceled
			}

			if (!apiKey.trim()) {
				await context.secrets.delete(providerKey);
				vscode.window.showInformationMessage(`${selectedProvider} 的 API Key 已清除。`);
				return;
			}

			await context.secrets.store(providerKey, apiKey.trim());
			vscode.window.showInformationMessage(`${selectedProvider} 的 API Key 已保存。`);
		})
	);

	context.subscriptions.push(
		vscode.commands.registerCommand("modelbridge.openConfig", async () => {
			ConfigViewPanel.openPanel(context.extensionUri, context.secrets);
		})
	);

	// Register the generateGitCommitMessage command handler
	context.subscriptions.push(
		vscode.commands.registerCommand("modelbridge.generateGitCommitMessage", async (scm) => {
			generateCommitMsg(context.secrets, scm);
		}),
		vscode.commands.registerCommand("modelbridge.abortGitCommitMessage", () => {
			abortCommitGeneration();
		})
	);

	// Watch for logLevel configuration changes
	let modelsChangedTimer: NodeJS.Timeout | undefined;
	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration((e) => {
			if (e.affectsConfiguration("modelbridge.logLevel")) {
				logger.reloadConfig();
			}
			if (e.affectsConfiguration("modelbridge.models") || e.affectsConfiguration("modelbridge.baseUrl")) {
				if (modelsChangedTimer) {
					clearTimeout(modelsChangedTimer);
				}
				modelsChangedTimer = setTimeout(() => {
					modelsChangedTimer = undefined;
					invalidateModelsCache();
					provider.notifyModelsChanged();
				}, 400);
			}
		}),
		{
			dispose: () => {
				if (modelsChangedTimer) {
					clearTimeout(modelsChangedTimer);
					modelsChangedTimer = undefined;
				}
			},
		}
	);
}

export function deactivate() {}
