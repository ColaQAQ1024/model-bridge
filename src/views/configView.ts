import * as vscode from "vscode";
import type { HFApiMode, HFModelItem } from "../types";
import { normalizeUserModels, parseModelId } from "../utils";
import { fetchModels } from "../provideModel";
import { enrichModelMetadata } from "../modelMetadata";
import { VersionManager } from "../versionManager";

interface InitPayload {
	baseUrl: string;
	apiKey: string;
	delay: number;
	readFileLines: number;
	retry: {
		enabled?: boolean;
		max_attempts?: number;
		interval_ms?: number;
		status_codes?: number[];
	};
	commitModel: string;
	commitLanguage: string;
	models: HFModelItem[];
	providerKeys: Record<string, string>;
}

interface ExportConfig {
	version: string;
	exportDate: string;
	baseUrl: string;
	apiKey: string;
	delay: number;
	retry: {
		enabled?: boolean;
		max_attempts?: number;
		interval_ms?: number;
		status_codes?: number[];
	};
	commitLanguage: string;
	commitModel: string;
	models: HFModelItem[];
	providerKeys: Record<string, string>;
	readFileLines: number;
}

type IncomingMessage =
	| { type: "requestInit" }
	| {
			type: "saveGlobalConfig";
			baseUrl: string;
			apiKey: string;
			delay: number;
			readFileLines: number;
			retry: { enabled?: boolean; max_attempts?: number; interval_ms?: number; status_codes?: number[] };
			commitModel: string;
			commitLanguage: string;
	  }
	| {
			type: "fetchModels";
			baseUrl: string;
			apiKey: string;
			apiMode?: HFApiMode | string;
			headers?: Record<string, string>;
	  }
	| {
			type: "addProvider";
			provider: string;
			baseUrl?: string;
			apiKey?: string;
			apiMode?: string;
			headers?: Record<string, string>;
	  }
	| {
			type: "updateProvider";
			provider: string;
			baseUrl?: string;
			apiKey?: string;
			apiMode?: string;
			headers?: Record<string, string>;
	  }
	| { type: "deleteProvider"; provider: string }
	| {
			type: "syncProviderModels";
			provider: string;
			baseUrl?: string;
			apiKey?: string;
			apiMode?: string;
			headers?: Record<string, string>;
	  }
	| {
			type: "addModels";
			models: HFModelItem[];
			updateExisting?: boolean;
			removeModelIds?: string[];
			provider?: string;
	  }
	| { type: "addModel"; model: HFModelItem }
	| { type: "updateModel"; model: HFModelItem; originalModelId?: string; originalConfigId?: string }
	| { type: "deleteModel"; modelId: string }
	| { type: "requestConfirm"; id: string; message: string; action: string }
	| { type: "exportConfig" }
	| { type: "importConfig" };

type OutgoingMessage =
	| { type: "init"; payload: InitPayload }
	| { type: "modelsFetched"; models: HFModelItem[] }
	| { type: "confirmResponse"; id: string; confirmed: boolean };

/** Convert an unknown value into a positive integer, otherwise undefined. */
function toPositiveInt(value: unknown): number | undefined {
	const n = typeof value === "string" ? Number(value) : value;
	return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

type FetchedModelMeta = Partial<
	Pick<HFModelItem, "displayName" | "context_length" | "max_completion_tokens" | "vision" | "supportsTools">
>;

/** Read a boolean-ish value from an unknown field. */
function toBoolean(value: unknown): boolean | undefined {
	if (typeof value === "boolean") {
		return value;
	}
	if (typeof value === "string") {
		const v = value.trim().toLowerCase();
		if (v === "true" || v === "yes" || v === "1") {
			return true;
		}
		if (v === "false" || v === "no" || v === "0") {
			return false;
		}
	}
	return undefined;
}

/**
 * Extract parameter metadata (context length, output limit, vision, tool calling, display name)
 * from a provider model listing entry. Supports OpenAI-compatible / OpenRouter-style entries
 * and Gemini-style fields.
 */
function extractFetchedMeta(raw: HFModelItem): FetchedModelMeta {
	const r = raw as unknown as Record<string, unknown>;
	const topProvider = (r.top_provider && typeof r.top_provider === "object" ? r.top_provider : {}) as Record<
		string,
		unknown
	>;
	const architecture = (r.architecture && typeof r.architecture === "object" ? r.architecture : {}) as Record<
		string,
		unknown
	>;
	const modalities = Array.isArray(architecture.input_modalities) ? architecture.input_modalities : [];
	// OpenRouter reports a combined modality string like "text+image->text"
	const modality = typeof architecture.modality === "string" ? architecture.modality : "";
	const name = [r.displayName, r.name].find((v): v is string => typeof v === "string" && v.trim() !== "");
	const contextLength =
		toPositiveInt(r.context_length) ??
		toPositiveInt(r.context_window) ??
		toPositiveInt(r.inputTokenLimit) ??
		toPositiveInt(topProvider.context_length);
	const maxOutput =
		toPositiveInt(r.max_completion_tokens) ??
		toPositiveInt(r.outputTokenLimit) ??
		toPositiveInt(topProvider.max_completion_tokens);

	// Vision: explicit flags win, otherwise fall back to modality declarations
	const visionFlag =
		toBoolean(r.vision) ??
		toBoolean(r.supports_vision) ??
		toBoolean(topProvider.supports_vision) ??
		(modalities.includes("image") ? true : undefined) ??
		(modality.includes("image") ? true : undefined);

	// Tool calling: explicit flags win, otherwise fall back to modality declarations
	const toolsFlag =
		toBoolean(r.supports_tools) ??
		toBoolean(topProvider.supports_tools) ??
		(modality.includes("->text") ? true : undefined);

	const meta: FetchedModelMeta = {};
	if (name) {
		meta.displayName = name.trim();
	}
	if (contextLength) {
		meta.context_length = contextLength;
	}
	if (maxOutput) {
		meta.max_completion_tokens = maxOutput;
	}
	if (visionFlag !== undefined) {
		meta.vision = visionFlag;
	}
	if (toolsFlag !== undefined) {
		meta.supportsTools = toolsFlag;
	}
	return meta;
}

export class ConfigViewPanel {
	public static currentPanel: ConfigViewPanel | undefined;
	private readonly panel: vscode.WebviewPanel;
	private readonly extensionUri: vscode.Uri;
	private readonly secrets: vscode.SecretStorage;
	private disposables: vscode.Disposable[] = [];

	public static openPanel(extensionUri: vscode.Uri, secrets: vscode.SecretStorage) {
		const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

		if (ConfigViewPanel.currentPanel) {
			ConfigViewPanel.currentPanel.panel.reveal(column);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			"modelbridge.config",
			"Model Bridge 控制台",
			column || vscode.ViewColumn.One,
			{
				enableScripts: true,
				retainContextWhenHidden: true,
				localResourceRoots: [vscode.Uri.joinPath(extensionUri, "out"), vscode.Uri.joinPath(extensionUri, "assets")],
			}
		);

		ConfigViewPanel.currentPanel = new ConfigViewPanel(panel, extensionUri, secrets);
	}

	private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, secrets: vscode.SecretStorage) {
		this.panel = panel;
		this.extensionUri = extensionUri;
		this.secrets = secrets;

		this.update();

		this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

		this.panel.webview.onDidReceiveMessage(
			async (message) => {
				this.handleMessage(message).catch((err) => {
					console.error("[modelbridge] handleMessage failed", err);
					vscode.window.showErrorMessage(
						err instanceof Error ? err.message : `处理配置消息[${message.type}]时发生未知错误。`
					);
				});
			},
			null,
			this.disposables
		);

		// Send initialization data
		this.sendInit();
	}

	private async update() {
		const webview = this.panel.webview;
		this.panel.webview.html = await this.getHtml(webview);
	}

	public dispose() {
		ConfigViewPanel.currentPanel = undefined;

		this.panel.dispose();

		while (this.disposables.length) {
			const x = this.disposables.pop();
			if (x) {
				x.dispose();
			}
		}
	}

	async handleMessage(message: IncomingMessage) {
		switch (message.type) {
			case "requestInit":
				await this.sendInit();
				break;
			case "saveGlobalConfig":
				await this.saveGlobalConfig(
					message.baseUrl,
					message.apiKey,
					message.delay,
					message.readFileLines,
					message.retry,
					message.commitModel,
					message.commitLanguage
				);
				break;
			case "fetchModels": {
				try {
					const { models } = await fetchModels(message.baseUrl, message.apiKey, message.apiMode, message.headers);
					const enriched = await Promise.all(models.map((m: HFModelItem) => enrichModelMetadata(m)));
					this.panel.webview.postMessage({
						type: "modelsFetched",
						models: enriched.map((m) => ({ id: m.id, ...extractFetchedMeta(m) })),
					});
				} catch (err) {
					console.error("[modelbridge] fetchModels failed", err);
					const errorMessage = err instanceof Error ? err.message : String(err);
					this.panel.webview.postMessage({ type: "modelsFetchError", error: errorMessage });
				}
				break;
			}
			case "addProvider":
				await this.addProvider(message.provider, message.baseUrl, message.apiKey, message.apiMode, message.headers);
				break;
			case "updateProvider":
				await this.updateProvider(message.provider, message.baseUrl, message.apiKey, message.apiMode, message.headers);
				break;
			case "syncProviderModels":
				await this.syncProviderModels(
					message.provider,
					message.baseUrl,
					message.apiKey,
					message.apiMode,
					message.headers
				);
				break;
			case "addModels":
				await this.addModels(
					message.models,
					message.updateExisting === true,
					message.provider,
					Array.isArray(message.removeModelIds) ? message.removeModelIds : []
				);
				break;
			case "deleteProvider":
				await this.deleteProvider(message.provider);
				break;
			case "addModel":
				await this.addModel(message.model);
				break;
			case "updateModel":
				await this.updateModel(message.model, message.originalModelId, message.originalConfigId);
				break;
			case "requestConfirm":
				await this.handleConfirmRequest(message.id, message.message, message.action);
				break;
			case "deleteModel":
				await this.deleteModel(message.modelId);
				break;
			case "exportConfig":
				await this.exportConfig();
				break;
			case "importConfig":
				await this.importConfig();
				break;
			default:
				break;
		}
	}

	private async handleConfirmRequest(id: string, message: string, action: string) {
		let confirmed: boolean | string | undefined;

		if (action === "showInfo") {
			// For informational messages, just show the message without confirmation
			await vscode.window.showInformationMessage(message);
			confirmed = true;
		} else {
			// For confirmation requests, show Yes/No dialog
			confirmed = await vscode.window.showInformationMessage(message, { modal: true }, "是", "否");
		}

		// Send response back to webview
		this.panel.webview.postMessage({
			type: "confirmResponse",
			id: id,
			confirmed: action === "showInfo" ? true : confirmed === "是",
		} as OutgoingMessage);
	}

	private async sendInit() {
		const config = vscode.workspace.getConfiguration();
		const baseUrl = config.get<string>("modelbridge.baseUrl", "https://api.openai.com/v1");
		const models = normalizeUserModels(config.get<unknown>("modelbridge.models", []));

		const apiKey = (await this.secrets.get("modelbridge.apiKey")) ?? "";
		const providerKeys: Record<string, string> = {};
		const providers = Array.from(new Set(models.map((m) => m.owned_by).filter(Boolean)));
		for (const provider of providers) {
			const normalized = provider.toLowerCase();
			let key = await this.secrets.get(`modelbridge.apiKey.${normalized}`);
			if (!key && normalized !== provider) {
				// Backward compat: previous versions stored provider keys with original casing.
				const legacy = await this.secrets.get(`modelbridge.apiKey.${provider}`);
				if (legacy) {
					key = legacy;
					await this.secrets.store(`modelbridge.apiKey.${normalized}`, legacy);
					await this.secrets.delete(`modelbridge.apiKey.${provider}`);
				}
			}
			if (key) {
				providerKeys[provider] = key;
			}
		}

		const delay = config.get<number>("modelbridge.delay", 0);
		const retry = config.get<{
			enabled?: boolean;
			max_attempts?: number;
			interval_ms?: number;
			status_codes?: number[];
		}>("modelbridge.retry", {
			enabled: true,
			max_attempts: 3,
			interval_ms: 1000,
		});

		const foundModel = models.find((model) => model.useForCommitGeneration === true);
		const commitModel = foundModel ? `${foundModel.id}${foundModel.configId ? "::" + foundModel.configId : ""}` : "";
		const commitLanguage = config.get<string>("modelbridge.commitLanguage", "English");
		const readFileLines = config.get<number>("modelbridge.readFileLines", 0);
		const payload: InitPayload = {
			baseUrl,
			apiKey,
			delay,
			readFileLines,
			retry,
			commitModel,
			commitLanguage,
			models,
			providerKeys,
		};
		this.panel.webview.postMessage({ type: "init", payload });
	}

	private async saveGlobalConfig(
		rawBaseUrl: string,
		rawApiKey: string,
		delay: number,
		readFileLines: number,
		retry: { enabled?: boolean; max_attempts?: number; interval_ms?: number; status_codes?: number[] },
		commitModel: string,
		commitLanguage: string
	) {
		const baseUrl = rawBaseUrl.trim();
		const apiKey = rawApiKey.trim();
		const config = vscode.workspace.getConfiguration();
		await config.update("modelbridge.baseUrl", baseUrl, vscode.ConfigurationTarget.Global);
		await config.update("modelbridge.delay", delay, vscode.ConfigurationTarget.Global);
		await config.update("modelbridge.readFileLines", readFileLines, vscode.ConfigurationTarget.Global);
		await config.update("modelbridge.retry", retry, vscode.ConfigurationTarget.Global);
		await config.update("modelbridge.commitLanguage", commitLanguage, vscode.ConfigurationTarget.Global);
		if (apiKey) {
			await this.secrets.store("modelbridge.apiKey", apiKey);
		} else {
			await this.secrets.delete("modelbridge.apiKey");
		}

		// Update models to set useForCommitGeneration based on selected commitModel
		if (commitModel) {
			const models = config.get<HFModelItem[]>("modelbridge.models", []);
			const updatedModels = models.map((model) => {
				const fullModelId = `${model.id}${model.configId ? "::" + model.configId : ""}`;
				if (fullModelId === commitModel) {
					return { ...model, useForCommitGeneration: true };
				} else {
					const { useForCommitGeneration: _useForCommitGeneration, ...rest } = model;
					return rest;
				}
			});
			await config.update("modelbridge.models", updatedModels, vscode.ConfigurationTarget.Global);
		}

		vscode.window.showInformationMessage("全局 Base URL、延迟、重试与 API Key 已保存到全局设置。");
		// Send refresh signal to frontend
		await this.sendInit();
	}

	private async getHtml(webview: vscode.Webview) {
		const nonce = this.getNonce();
		const assetsRoot = vscode.Uri.joinPath(this.extensionUri, "assets", "configView");
		const templatePath = vscode.Uri.joinPath(assetsRoot, "configView.html");
		const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(assetsRoot, "configView.css"));
		const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(assetsRoot, "configView.js"));
		const csp = [
			`default-src 'none'`,
			`img-src ${webview.cspSource} https:`,
			`style-src ${webview.cspSource} 'unsafe-inline'`,
			`script-src ${webview.cspSource} 'nonce-${nonce}'`,
		].join("; ");

		const raw = await vscode.workspace.fs.readFile(templatePath);
		let html = new TextDecoder("utf-8").decode(raw);
		html = html
			.replaceAll("%CSP_SOURCE%", csp)
			.replaceAll("%NONCE%", nonce)
			.replace("%CSS_URI%", cssUri.toString())
			.replace("%SCRIPT_URI%", jsUri.toString());
		return html;
	}

	private getNonce() {
		return Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
	}

	private async addProvider(
		provider: string,
		baseUrl?: string,
		apiKey?: string,
		apiMode?: string,
		headers?: Record<string, string>
	) {
		const trimmedProvider = provider.trim();
		if (!trimmedProvider) {
			vscode.window.showErrorMessage("请填写服务商 ID。");
			return;
		}
		const normalizedProvider = trimmedProvider.toLowerCase();
		// Save API key for the provider
		if (apiKey) {
			await this.secrets.store(`modelbridge.apiKey.${normalizedProvider}`, apiKey);
			if (trimmedProvider !== normalizedProvider) {
				await this.secrets.delete(`modelbridge.apiKey.${trimmedProvider}`);
			}
		}

		// Save provider configuration to the model list
		const config = vscode.workspace.getConfiguration();
		const models = normalizeUserModels(config.get<unknown>("modelbridge.models", []));

		// If the provider doesn't have models yet, add a default model
		const hasProviderModels = models.some((model) => model.owned_by === trimmedProvider);
		if (!hasProviderModels) {
			const defaultModel: HFModelItem = {
				id: `__provider__${trimmedProvider}`,
				owned_by: trimmedProvider,
				baseUrl: baseUrl,
				apiMode: (apiMode as HFApiMode) || "openai",
				headers: headers,
			};
			models.push(defaultModel);
		}

		await config.update("modelbridge.models", models, vscode.ConfigurationTarget.Global);
		vscode.window.showInformationMessage(`服务商 ${provider} 已添加。`);
		// Send refresh signal to frontend
		await this.sendInit();
	}

	private async updateProvider(
		provider: string,
		baseUrl?: string,
		apiKey?: string,
		apiMode?: string,
		headers?: Record<string, string>
	) {
		const trimmedProvider = provider.trim();
		if (!trimmedProvider) {
			vscode.window.showErrorMessage("请填写服务商 ID。");
			return;
		}
		const normalizedProvider = trimmedProvider.toLowerCase();
		// Update provider API key
		if (apiKey) {
			await this.secrets.store(`modelbridge.apiKey.${normalizedProvider}`, apiKey);
			if (trimmedProvider !== normalizedProvider) {
				await this.secrets.delete(`modelbridge.apiKey.${trimmedProvider}`);
			}
		} else {
			await this.secrets.delete(`modelbridge.apiKey.${normalizedProvider}`);
			if (trimmedProvider !== normalizedProvider) {
				await this.secrets.delete(`modelbridge.apiKey.${trimmedProvider}`);
			}
		}

		// Update the provider's configuration in the model list
		const config = vscode.workspace.getConfiguration();
		const models = normalizeUserModels(config.get<unknown>("modelbridge.models", []));

		const updatedModels = models.map((model) => {
			if (model.owned_by === trimmedProvider) {
				const { headers: _, ...rest } = model;
				return {
					...rest,
					baseUrl: baseUrl || model.baseUrl,
					apiMode: (apiMode as HFApiMode) || model.apiMode,
					...(headers !== undefined && { headers }),
				};
			}
			return model;
		});

		await config.update("modelbridge.models", updatedModels, vscode.ConfigurationTarget.Global);
		vscode.window.showInformationMessage(`服务商 ${provider} 已更新。`);
		// Send refresh signal to frontend
		await this.sendInit();
	}

	private async deleteProvider(provider: string) {
		const trimmedProvider = provider.trim();
		if (!trimmedProvider) {
			vscode.window.showErrorMessage("请填写服务商 ID。");
			return;
		}
		const normalizedProvider = trimmedProvider.toLowerCase();
		// Delete provider API key
		await this.secrets.delete(`modelbridge.apiKey.${normalizedProvider}`);
		if (trimmedProvider !== normalizedProvider) {
			await this.secrets.delete(`modelbridge.apiKey.${trimmedProvider}`);
		}

		// Remove all models of this provider from the model list
		const config = vscode.workspace.getConfiguration();
		const models = normalizeUserModels(config.get<unknown>("modelbridge.models", []));
		const filteredModels = models.filter((model) => model.owned_by !== trimmedProvider);

		await config.update("modelbridge.models", filteredModels, vscode.ConfigurationTarget.Global);
		vscode.window.showInformationMessage(`服务商 ${provider} 及其下全部模型已删除。`);
		// Send refresh signal to frontend
		await this.sendInit();
	}

	/**
	 * Fetch the remote model list for a provider and push the result to the webview,
	 * where the user picks which models to import.
	 */
	private async syncProviderModels(
		provider: string,
		baseUrl?: string,
		apiKey?: string,
		apiMode?: string,
		headers?: Record<string, string>
	) {
		const trimmedProvider = provider.trim();
		const config = vscode.workspace.getConfiguration();
		const models = normalizeUserModels(config.get<unknown>("modelbridge.models", []));
		const existing = models.find((m) => m.owned_by === trimmedProvider && !m.id.startsWith("__provider__"));
		const effectiveBaseUrl = baseUrl || existing?.baseUrl || config.get<string>("modelbridge.baseUrl", "");
		const effectiveMode = (apiMode || existing?.apiMode || "openai") as string;
		const effectiveKey =
			apiKey ||
			(await this.secrets.get(`modelbridge.apiKey.${trimmedProvider.toLowerCase()}`)) ||
			(await this.secrets.get("modelbridge.apiKey")) ||
			"";

		if (!effectiveBaseUrl) {
			this.panel.webview.postMessage({ type: "syncResult", provider: trimmedProvider, error: "请填写 Base URL。" });
			return;
		}

		try {
			const { models: remote } = await fetchModels(
				effectiveBaseUrl,
				effectiveKey,
				effectiveMode,
				headers ?? existing?.headers
			);
			// Enrich with curated metadata (tool calling / vision / token limits) from models.dev,
			// falling back to whatever the provider itself reported.
			const items = await Promise.all(
				remote
					.filter((m) => m.id && !m.id.startsWith("__provider__"))
					.map(async (m) => {
						const enriched = await enrichModelMetadata(m);
						return { id: enriched.id, ...extractFetchedMeta(enriched) };
					})
			);
			this.panel.webview.postMessage({
				type: "syncResult",
				provider: trimmedProvider,
				models: items,
			});
		} catch (err) {
			console.error("[modelbridge] syncProviderModels failed", err);
			const errorMessage = err instanceof Error ? err.message : String(err);
			this.panel.webview.postMessage({ type: "syncResult", provider: trimmedProvider, error: errorMessage });
		}
	}

	/**
	 * Batch-add (or update existing) models in one configuration write.
	 * When `removeModelIds` is provided, those models of `provider` are pruned
	 * because the upstream service no longer lists them.
	 */
	private async addModels(newModels: HFModelItem[], updateExisting: boolean, provider?: string, removeModelIds: string[] = []) {
		const config = vscode.workspace.getConfiguration();
		const models = normalizeUserModels(config.get<unknown>("modelbridge.models", []));
		let added = 0;
		let updated = 0;

		const shouldRemove = new Set(
			removeModelIds.filter((id) => typeof id === "string" && id.length > 0 && !id.startsWith("__provider__"))
		);
		let removed = 0;
		if (shouldRemove.size > 0) {
			for (let i = models.length - 1; i >= 0; i--) {
				const m = models[i];
				if (!m || m.id.startsWith("__provider__")) {
					continue;
				}
				if (provider && m.owned_by !== provider) {
					continue;
				}
				if (shouldRemove.has(m.id)) {
					models.splice(i, 1);
					removed++;
				}
			}
		}

		for (const model of newModels) {
			if (!model?.id || !model.owned_by) {
				continue;
			}
			const index = models.findIndex(
				(m) =>
					m.id === model.id &&
					m.owned_by === model.owned_by &&
					((model.configId && m.configId === model.configId) || (!model.configId && !m.configId))
			);
			if (index === -1) {
				models.push(model);
				added++;
			} else if (updateExisting) {
				models[index] = { ...models[index], ...model };
				updated++;
			}
		}

		await config.update("modelbridge.models", models, vscode.ConfigurationTarget.Global);
		const lines = [`新增 ${added} 个`, `更新 ${updated} 个`];
		if (removed > 0) {
			lines.push(`移除 ${removed} 个`);
		}
		vscode.window.showInformationMessage(`模型已同步：${lines.join("，")}。`);
		await this.sendInit();
	}

	private async addModel(model: HFModelItem) {
		const config = vscode.workspace.getConfiguration();
		const models = config.get<HFModelItem[]>("modelbridge.models", []);

		// Check if model with same id and configId already exists
		const existingIndex = models.findIndex(
			(m) =>
				m.id === model.id && ((model.configId && m.configId === model.configId) || (!model.configId && !m.configId))
		);
		if (existingIndex !== -1) {
			vscode.window.showErrorMessage(`模型 ${model.id}${model.configId ? "::" + model.configId : ""} 已存在。`);
			return;
		}

		models.push(model);
		await config.update("modelbridge.models", models, vscode.ConfigurationTarget.Global);
		vscode.window.showInformationMessage(
			`模型 ${model.id}${model.configId ? "::" + model.configId : ""} 已添加。`
		);
		// Send refresh signal to frontend
		await this.sendInit();
	}

	private async updateModel(model: HFModelItem, originalModelId?: string, originalConfigId?: string) {
		const config = vscode.workspace.getConfiguration();
		const models = config.get<HFModelItem[]>("modelbridge.models", []);

		// Find the model to update based on original id and configId
		const updatedModels = models.map((m) => {
			// Check if this is the model we want to update
			// If originalConfigId is undefined (meaning it was originally null/undefined),
			// then look for a model with no configId
			const isTargetModel =
				m.id === originalModelId &&
				((originalConfigId && m.configId === originalConfigId) || (!originalConfigId && !m.configId));

			if (isTargetModel) {
				// Update with new values
				return model;
			}
			return m;
		});

		await config.update("modelbridge.models", updatedModels, vscode.ConfigurationTarget.Global);
		vscode.window.showInformationMessage(
			`模型 ${model.id}${model.configId ? "::" + model.configId : ""} 已更新。`
		);
		// Send refresh signal to frontend
		await this.sendInit();
	}

	private async deleteModel(modelId: string) {
		const config = vscode.workspace.getConfiguration();
		const models = config.get<HFModelItem[]>("modelbridge.models", []);
		const parsedModelId = parseModelId(modelId);

		const filteredModels = models.filter((model) => {
			return !(
				model.id === parsedModelId.baseId &&
				((parsedModelId.configId && model.configId === parsedModelId.configId) ||
					(!parsedModelId.configId && !model.configId))
			);
		});

		await config.update("modelbridge.models", filteredModels, vscode.ConfigurationTarget.Global);
		vscode.window.showInformationMessage(`模型 ${modelId} 已删除。`);
		// Send refresh signal to frontend
		await this.sendInit();
	}

	private async exportConfig() {
		try {
			const config = vscode.workspace.getConfiguration();
			const baseUrl = config.get<string>("modelbridge.baseUrl", "https://api.openai.com/v1");
			const apiKey = (await this.secrets.get("modelbridge.apiKey")) ?? "";
			const delay = config.get<number>("modelbridge.delay", 0);
			const retry = config.get<{
				enabled?: boolean;
				max_attempts?: number;
				interval_ms?: number;
				status_codes?: number[];
			}>("modelbridge.retry", {
				enabled: true,
				max_attempts: 3,
				interval_ms: 1000,
			});
			const commitLanguage = config.get<string>("modelbridge.commitLanguage", "English");
			const readFileLines = config.get<number>("modelbridge.readFileLines", 0);
			const models = normalizeUserModels(config.get<unknown>("modelbridge.models", []));

			const foundModel = models.find((model) => model.useForCommitGeneration === true);
			const commitModel = foundModel ? `${foundModel.id}${foundModel.configId ? "::" + foundModel.configId : ""}` : "";

			const providerKeys: Record<string, string> = {};
			const providers = Array.from(new Set(models.map((m) => m.owned_by).filter(Boolean)));
			for (const provider of providers) {
				const normalized = provider.toLowerCase();
				const key = await this.secrets.get(`modelbridge.apiKey.${normalized}`);
				if (key) {
					providerKeys[provider] = key;
				}
			}

			const exportData: ExportConfig = {
				version: VersionManager.getVersion(),
				exportDate: new Date().toISOString(),
				baseUrl,
				apiKey,
				delay,
				retry,
				commitLanguage,
				commitModel,
				models,
				readFileLines,
				providerKeys,
			};

			const uri = await vscode.window.showSaveDialog({
				defaultUri: vscode.Uri.file(`modelbridge-config-${new Date().toISOString().split("T")[0]}.json`),
				filters: { "JSON 文件": ["json"] },
				title: "导出 Model Bridge 配置",
			});

			if (!uri) {
				vscode.window.showInformationMessage("已取消导出配置。");
				return;
			}

			const encoder = new TextEncoder();
			await vscode.workspace.fs.writeFile(uri, encoder.encode(JSON.stringify(exportData, null, 2)));

			vscode.window.showInformationMessage(`配置已导出到 ${uri.fsPath}`);
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : "未知错误";
			vscode.window.showErrorMessage(`导出配置失败：${errorMessage}`);
		}
	}

	private async importConfig() {
		try {
			const uri = await vscode.window.showOpenDialog({
				canSelectFiles: true,
				canSelectFolders: false,
				canSelectMany: false,
				filters: { "JSON 文件": ["json"] },
				title: "导入 Model Bridge 配置",
			});

			if (!uri || uri.length === 0) {
				vscode.window.showInformationMessage("已取消导入配置。");
				return;
			}

			const content = await vscode.workspace.fs.readFile(uri[0]);
			const decoder = new TextDecoder();
			const jsonContent = decoder.decode(content);
			const importData = JSON.parse(jsonContent) as ExportConfig;

			if (!Array.isArray(importData.models)) {
				throw new Error("配置文件无效：models 必须为数组");
			}

			const config = vscode.workspace.getConfiguration();

			await config.update("modelbridge.baseUrl", importData.baseUrl, vscode.ConfigurationTarget.Global);
			await config.update("modelbridge.delay", importData.delay, vscode.ConfigurationTarget.Global);
			await config.update("modelbridge.retry", importData.retry, vscode.ConfigurationTarget.Global);
			await config.update("modelbridge.readFileLines", importData.readFileLines, vscode.ConfigurationTarget.Global);
			await config.update("modelbridge.commitLanguage", importData.commitLanguage, vscode.ConfigurationTarget.Global);

			if (importData.apiKey) {
				await this.secrets.store("modelbridge.apiKey", importData.apiKey);
			} else {
				await this.secrets.delete("modelbridge.apiKey");
			}

			await config.update("modelbridge.models", importData.models, vscode.ConfigurationTarget.Global);

			for (const [provider, key] of Object.entries(importData.providerKeys)) {
				const normalized = provider.toLowerCase();
				if (key) {
					await this.secrets.store(`modelbridge.apiKey.${normalized}`, key);
				} else {
					await this.secrets.delete(`modelbridge.apiKey.${normalized}`);
				}
			}

			vscode.window.showInformationMessage("配置导入成功。");
			await this.sendInit();
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : "未知错误";
			vscode.window.showErrorMessage(`导入配置失败：${errorMessage}`);
		}
	}
}
