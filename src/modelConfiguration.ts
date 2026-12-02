import type * as vscode from "vscode";
import type { HFModelItem } from "./types";

export type ReasoningEffortPickerValue = "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

const REASONING_EFFORT_VALUES: readonly ReasoningEffortPickerValue[] = [
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

export const REASONING_EFFORT_CONFIGURATION_SCHEMA = {
	properties: {
		reasoningEffort: {
			type: "string",
			title: "推理强度",
			enum: REASONING_EFFORT_VALUES,
			enumItemLabels: ["极低", "低", "中", "高", "超高", "最高"],
			enumDescriptions: [
				"最小推理预算",
				"较低推理预算",
				"均衡推理预算",
				"较高推理预算",
				"很高推理预算",
				"最大推理预算",
			],
			default: "medium",
			group: "navigation",
		},
	},
} as const;

export function createReasoningEffortConfigurationSchema(
	defaultValue: ReasoningEffortPickerValue,
	supportedEfforts?: readonly string[]
) {
	const levels = supportedEfforts?.filter(isReasoningEffortValue) ?? [];
	const enumValues = levels.length > 1 ? levels : REASONING_EFFORT_VALUES;
	const base = REASONING_EFFORT_CONFIGURATION_SCHEMA.properties.reasoningEffort;
	const labelFor = (value: ReasoningEffortPickerValue) => base.enumItemLabels[REASONING_EFFORT_VALUES.indexOf(value)];
	const descriptionFor = (value: ReasoningEffortPickerValue) =>
		base.enumDescriptions[REASONING_EFFORT_VALUES.indexOf(value)];
	return {
		properties: {
			reasoningEffort: {
				...base,
				enum: enumValues,
				enumItemLabels: enumValues.map(labelFor),
				enumDescriptions: enumValues.map(descriptionFor),
				default: enumValues.includes(defaultValue) ? defaultValue : enumValues[0],
			},
		},
	} as const;
}

export type ModelConfigurationOptions = vscode.ProvideLanguageModelChatResponseOptions & {
	readonly modelConfiguration?: Record<string, unknown>;
	readonly configuration?: Record<string, unknown>;
};

export type ModelPickerChatInformation = vscode.LanguageModelChatInformation & {
	readonly isUserSelectable?: boolean;
	readonly detail?: string;
	readonly tooltip?: string;
	readonly configurationSchema?: ReturnType<typeof createReasoningEffortConfigurationSchema>;
};

export function isReasoningEffortPickerEnabled(
	model: HFModelItem | undefined
): model is HFModelItem & { reasoning_effort: ReasoningEffortPickerValue } {
	return isReasoningEffortValue(model?.reasoning_effort);
}

/**
 * Whether the model exposes an effort control, either via a configured default
 * or via the effort levels reported by models.dev. Used to decide if a request
 * should carry effort at all, so unsupported models are not sent unknown fields.
 */
export function modelSupportsReasoningEffort(model: HFModelItem | undefined): boolean {
	return isReasoningEffortValue(model?.reasoning_effort) || (model?.supportedReasoningEfforts?.length ?? 0) > 1;
}

export function getConfiguredReasoningEffort(
	options: vscode.ProvideLanguageModelChatResponseOptions | undefined,
	fallback: ReasoningEffortPickerValue = "medium"
): ReasoningEffortPickerValue {
	const modelOptions = options as ModelConfigurationOptions | undefined;
	const configuredEffort =
		modelOptions?.modelConfiguration?.reasoningEffort ?? modelOptions?.configuration?.reasoningEffort;

	if (isReasoningEffortValue(configuredEffort)) {
		return configuredEffort;
	}
	return fallback;
}

export function isReasoningEffortValue(value: unknown): value is ReasoningEffortPickerValue {
	return typeof value === "string" && REASONING_EFFORT_VALUES.includes(value as ReasoningEffortPickerValue);
}
