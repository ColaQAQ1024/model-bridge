<div align="center">

<img src="assets/logo.png" alt="Model Bridge 图标" width="120" height="120">

# Model Bridge

**把 OpenAI / Ollama / Anthropic / Gemini 接口接入 GitHub Copilot Chat，并提供可视化控制台。**

[English](README.md) | 简体中文

[MIT 许可](./LICENSE) · [更新日志](./CHANGELOG.md) · [贡献指南](./CONTRIBUTING.md) · [安全策略](./SECURITY.md)

</div>

> 本项目是 [oai-compatible-copilot](https://github.com/JohnnyZ93/oai-compatible-copilot) 在 MIT 协议下的重命名分支，署名信息见 [NOTICE](./NOTICE)。

Model Bridge 以模型提供商的身份注册到 GitHub Copilot Chat。把它指向任意 OpenAI 兼容网关——托管路由、自建 vLLM、本地 Ollama——你登记的每个模型都会出现在 Copilot 的模型选择器中，并带有正确的上下文长度、视觉与工具调用能力。

**本分支的改动：** 配置界面重建为分页式控制台。所有颜色取自当前 VS Code 主题，边框满足 WCAG 3:1 非文本对比度，焦点始终可见，整个控制台支持键盘导航。功能行为完全不变。

## 为什么选 Model Bridge

| | |
| :--- | :--- |
| **五种协议** | `openai`、`openai-responses`、`ollama`、`anthropic`、`gemini` —— 一个扩展全覆盖。 |
| **多服务商并存** | 每个服务商独立的密钥与地址；同一模型可用不同 `configId` 出现两次。 |
| **能力声明准确** | 逐模型声明视觉与工具调用，Copilot 才能正确路由。 |
| **默认即抗压** | 429/5xx 自动重试退避，支持逐模型限速延迟。 |
| **看得见消耗** | 状态栏实时 tok/s，悬停显示五分钟速率曲线与 Token 预算条。 |
| **提交信息生成** | 在源代码管理面板直接生成，支持 14 种语言。 |

## 特性

- **多 API 支持**：OpenAI / Ollama / Anthropic / Gemini（ModelScope、SiliconFlow、DeepSeek、vLLM 等）
- **视觉模型**：支持图像输入的模型可正确接收图片
- **高级配置**：逐模型控制思维链 / 推理
- **多供应商管理**：同时配置多个供应商，密钥自动管理
- **同模型多配置**：例如 GLM-4.6 开启/关闭思维链
- **可视化控制台**：全局策略、服务商、模型三分区
- **自动重试**：处理 429/500/502/503/504 并退避
- **Token 用量**：实时计数、生成速率、五分钟速率曲线
- **Git 集成**：从源代码管理视图生成提交信息
- **导入 / 导出**：分享与备份配置
- **工具优化**：避免 agent 对大文件读取小片段

## 环境要求

- VS Code 1.120.0 或更高版本。
- 至少一个 OpenAI 兼容接口的 API 密钥。

## 快速开始

1. 安装 **Model Bridge**：下载 [最新 VSIX](https://github.com/ColaQAQ1024/model-bridge/releases/latest)，运行 `code --install-extension model-bridge-0.4.3.vsix`；或从源码构建 `npm ci && npm run build`。
2. 命令面板运行 **Model Bridge: 打开 Model Bridge 控制台**。
3. 在 **服务商** 页添加服务商：填 Base URL 与 API Key，点 **保存并同步**。
4. 勾选需要的模型并应用。
5. 打开 Copilot Chat，点击模型选择器，选择 **Model Bridge**。

偏好直接写 JSON？配置 `modelbridge.baseUrl` 与 `modelbridge.models` 即可：

```json
"modelbridge.baseUrl": "https://api-inference.modelscope.cn/v1",
"modelbridge.models": [
    {
        "id": "Qwen/Qwen3-Coder-480B-A35B-Instruct",
        "owned_by": "modelscope",
        "context_length": 256000,
        "max_tokens": 8192,
        "temperature": 0,
        "top_p": 1
    }
]
```

## ✨ 配置界面

本扩展提供可视化配置界面，方便管理全局设置、供应商和模型，无需手动编辑 JSON 文件。

### 打开配置界面

有两种方式打开配置界面：

1. **通过命令面板**：
   - 按 `Ctrl+Shift+P`（macOS 上按 `Cmd+Shift+P`）
   - 搜索 "Model Bridge: 打开 Model Bridge 控制台"
   - 选择该命令打开配置面板

2. **通过状态栏**：
   - 点击 VS Code 右下角的 Model Bridge 状态栏项

<details>
<summary>点击展开详情</summary>

### 工作流示例

1. **添加供应商**：
   - 在供应商管理中点击 "Add Provider"
   - 输入供应商 ID："modelscope"
   - 输入 Base URL："https://api-inference.modelscope.cn/v1"
   - 输入 API Key：你的 ModelScope API 密钥
   - 选择 API 模式："openai"
   - 点击 "Save"

2. **添加模型**：
   - 在模型管理中点击 "Add Model"
   - 选择供应商："modelscope"
   - 输入模型 ID："Qwen/Qwen3-Coder-480B-A35B-Instruct"
   - 配置基本参数（上下文长度、最大 token 数等）
   - 点击 "Save Model"

3. **在 VS Code 中使用模型**：
   - 打开 GitHub Copilot Chat（`Ctrl+Shift+I` 或 `Cmd+Shift+I`）
   - 点击对话输入框的模型选择器
   - 选择 "Manage Models..."
   - 选择 **Model Bridge** 供应商
   - 选择已配置的模型
   - 开始与模型对话！

### 提示与最佳实践

- **重要**：如果使用配置界面，全局 baseURL 和 API 密钥将失效。
- **供应商 ID**：使用与服务匹配的描述性名称（如 "modelscope"、"iflow"、"anthropic"）
- **模型 ID**：使用供应商文档中的确切模型标识符
- **配置 ID**：多个配置使用有意义的名称，如 "thinking"、"no-thinking"、"fast"、"accurate"
- **Base URL 覆盖**：当同一供应商的不同模型来自不同端点时，设置模型专属 Base URL
- **及时保存**：更改会立即保存到 VS Code 设置中
- **刷新**：使用 "Refresh" 按钮从 VS Code 设置重新加载当前配置

### 模型家族与系统提示词

VS Code Copilot 针对特定模型优化了系统提示词。[详细介绍](https://github.com/microsoft/vscode-copilot-chat/blob/main/docs/prompts.md)

以下是 Copilot 支持的模型家族设置：

| 模型家族 | 通用 `family` | 具体模型 `family` | 备注 |
|---|---|---|---|
| Anthropic | 'claude', 'Anthropic'  | 'claude-sonnet-4-5', 'claude-haiku-4-5' |  |
| Gemini | 'gemini' | 'gemini-3-flash' | "github.copilot.chat.alternateGeminiModelFPrompt.enabled": true |
| xAI | 'grok-code' |  |  |
| OpenAI | 'gpt', 'o4-mini', 'o3-mini', 'OpenAI' | 'gpt-4.1', 'gpt-5-codex', 'gpt-5', 'gpt-5-mini', `!!family.startsWith('gpt-') && family.includes('-codex')`, `!!family.match(/^gpt-5\.\d+/i)` | "github.copilot.chat.alternateGptPrompt.enabled": true |

</details>

## ✨ 多 API 模式

本扩展支持五种不同的 API 协议，可与各种模型供应商对接。你可以通过 `apiMode` 参数为每个模型指定使用的 API 模式。

### 支持的 API 模式

1. **`openai`**（默认）- OpenAI Chat Completions API
   - 端点：`/chat/completions`
   - 请求头：`Authorization: Bearer <apiKey>`
   - 适用：大多数 OpenAI 兼容供应商（ModelScope、SiliconFlow 等）

2. **`openai-responses`** - OpenAI Responses API
   - 端点：`/responses`
   - 请求头：`Authorization: Bearer <apiKey>`
   - 适用：OpenAI 官方 Responses API（及兼容网关如 rsp4copilot）

3. **`ollama`** - Ollama 原生 API
   - 端点：`/api/chat`
   - 请求头：`Authorization: Bearer <apiKey>`（本地 Ollama 可省略）
   - 适用：本地 Ollama 实例

4. **`anthropic`** - Anthropic Claude API
   - 端点：`/v1/messages`
   - 请求头：`x-api-key: <apiKey>`
   - 适用：Anthropic Claude 模型

5. **`gemini`** - Gemini 原生 API
   - 端点：`/v1beta/models/{model}:streamGenerateContent?alt=sse`
   - 请求头：`x-goog-api-key: <apiKey>`
   - 适用：Google Gemini 模型（及兼容网关如 rsp4copilot）

<details>
<summary>点击展开详情</summary>

### 配置示例
多 API 模式混合配置：

```json
"modelbridge.models": [
    {
        "id": "GLM-4.6",
        "owned_by": "modelscope",
    },
    {
        "id": "llama3.2",
        "owned_by": "ollama",
        "baseUrl": "http://localhost:11434",
        "apiMode": "ollama"
    },
    {
        "id": "claude-3-5-sonnet-20241022",
        "owned_by": "anthropic",
        "baseUrl": "https://api.anthropic.com",
        "apiMode": "anthropic"
    }
]
```

### 重要说明
- 未指定 `apiMode` 时默认为 `"openai"`。
- 使用 `ollama` 模式时，可以不填 API 密钥（默认用 `ollama`）或填任意字符串。
- 每种 API 模式内部使用不同的消息转换逻辑，以匹配各自供应商的格式（工具、图像、思维链）。

</details>

## ✨ 多供应商指南

> 模型配置中的 `owned_by`（别名：`provider` / `provide`）用于分组供应商特定的 API 密钥。存储键为 `modelbridge.apiKey.<providerId小写>`。

1. 打开 VS Code 设置，配置 `modelbridge.models`。
2. 打开命令中心（Ctrl+Shift+P），搜索 "Model Bridge: 设置服务商 API Key" 来配置各供应商的 API 密钥。
3. 打开 GitHub Copilot Chat 界面。
4. 点击模型选择器，选择 "Manage Models..."。
5. 选择 **Model Bridge** 供应商。
6. 选择你想添加到模型选择器中的模型。

<details>
<summary>点击展开详情</summary>

### 配置示例

```json
"modelbridge.baseUrl": "https://api-inference.modelscope.cn/v1",
"modelbridge.models": [
    {
        "id": "Qwen/Qwen3-Coder-480B-A35B-Instruct",
        "owned_by": "modelscope",
        "context_length": 256000,
        "max_tokens": 8192,
        "temperature": 0,
        "top_p": 1
    },
    {
        "id": "qwen3-coder",
        "owned_by": "iflow",
        "baseUrl": "https://apis.iflow.cn/v1",
        "context_length": 256000,
        "max_tokens": 8192,
        "temperature": 0,
        "top_p": 1
    }
]
```

</details>

## ✨ 同模型多配置

你可以通过 `configId` 字段为同一个模型 ID 定义多个配置，实现同一基础模型针对不同场景使用不同的参数设置。

<details>
<summary>点击展开详情</summary>

使用方法：

1. 在模型配置中添加 `configId` 字段
2. 相同 `id` 的每个配置必须有不同的 `configId`
3. 模型将在 VS Code 模型选择器中显示为独立条目

### 配置示例

```json
"modelbridge.models": [
    {
        "id": "glm-4.6",
        "configId": "thinking",
        "owned_by": "zai",
        "temperature": 0.7,
        "top_p": 1,
        "thinking": {
            "type": "enabled"
        }
    },
    {
        "id": "glm-4.6",
        "configId": "no-thinking",
        "owned_by": "zai",
        "temperature": 0,
        "top_p": 1,
        "thinking": {
            "type": "disabled"
        }
    }
]
```

上述示例中，你将可以在 VS Code 中使用 glm-4.6 模型的两种不同配置：
- `glm-4.6::thinking` - 使用 GLM-4.6 并开启思维链
- `glm-4.6::no-thinking` - 使用 GLM-4.6 并关闭思维链

</details>

## ✨ 自定义请求头

你可以指定自定义 HTTP 请求头，这些请求头会在每次请求特定模型的供应商时发送。适用于：

- API 版本控制请求头
- 自定义认证请求头（除标准 Authorization 请求头之外）
- 某些 API 要求的供应商特定请求头
- 请求追踪或调试请求头

<details>
<summary>点击展开详情</summary>

### 自定义请求头示例

```json
"modelbridge.models": [
    {
        "id": "custom-model",
        "owned_by": "provider",
        "baseUrl": "https://api.example.com/v1",
        "headers": {
            "X-API-Version": "2024-01",
            "X-Request-Source": "vscode-copilot",
            "Custom-Auth-Token": "additional-token-if-needed"
        }
    }
]
```

**重要说明：**
- 自定义请求头与默认请求头（Authorization、Content-Type、User-Agent）合并
- 如果自定义请求头与默认请求头冲突，自定义请求头优先
- 请求头按模型粒度生效，可以为不同供应商设置不同的请求头
- 请求头的值必须是字符串

</details>

## ✨ 自定义请求体参数

`extra` 字段允许你向 API 请求体添加任意参数。适用于标准参数未覆盖的供应商特定功能。

### 工作原理
- `extra` 中的参数会直接合并到请求体中
- 适用于所有 API 模式（`openai`、`openai-responses`、`ollama`、`anthropic`、`gemini`）
- 值可以是任意合法的 JSON 类型（字符串、数字、布尔值、对象、数组）

<details>
<summary>点击展开详情</summary>

### 常见用例
- **OpenAI 特定参数**：`seed`、`logprobs`、`top_logprobs`、`suffix`、`presence_penalty`（如果不使用标准参数）
- **供应商特定功能**：自定义采样方法、调试标志
- **实验性参数**：API 供应商的 Beta 功能

### 配置示例

```json
"modelbridge.models": [
    {
        "id": "custom-model",
        "owned_by": "openai",
        "extra": {
            "seed": 42,
            "logprobs": true,
            "top_logprobs": 5,
            "suffix": "###",
            "presence_penalty": 0.1
        }
    },
    {
        "id": "local-model",
        "owned_by": "ollama",
        "baseUrl": "http://localhost:11434",
        "apiMode": "ollama",
        "extra": {
            "keep_alive": "5m",
            "raw": true
        }
    },
    {
        "id": "claude-model",
        "owned_by": "anthropic",
        "baseUrl": "https://api.anthropic.com",
        "apiMode": "anthropic",
        "extra": {
            "service_tier": "standard_only"
        }
    }
]
```

### 在 Copilot 中显示思维链
以下是让 Copilot 显示 **Thinking** 模块的供应商特定参数（需要供应商/模型支持）。

#### OpenAI Responses
使用 `apiMode: "openai-responses"` 并设置推理摘要模式：

```json
{
  "id": "gpt-4o-mini",
  "owned_by": "openai",
  "baseUrl": "https://api.openai.com/v1",
  "apiMode": "openai-responses",
  "reasoning_effort": "high",
  "extra": {
    "reasoning": {
      "summary": "detailed"
    }
  }
}
```

#### Gemini
使用 `apiMode: "gemini"` 并启用思维摘要：

```json
{
  "id": "gemini-3-flash-preview",
  "owned_by": "gemini",
  "baseUrl": "https://generativelanguage.googleapis.com",
  "apiMode": "gemini",
  "extra": {
    "generationConfig": {
      "thinkingConfig": {
        "includeThoughts": true
      }
    }
  }
}
```

### 重要说明
- `extra` 中的参数在标准参数之后添加
- 如果 `extra` 参数与标准参数冲突，`extra` 的值优先
- 仅用于供应商特定功能
- 标准参数（temperature、top_p 等）应尽可能使用其专用字段
- API 供应商必须支持你指定的参数

</details>

## 模型参数
所有参数支持为不同模型单独配置，提供高度灵活的模型调优能力。

- `id`（必填）：模型标识符
- `owned_by`（必填）：模型供应商
- `displayName`：在 Copilot 界面中显示的名称。
- `configId`：此模型的配置 ID。允许为同一模型定义不同设置（如 'glm-4.6::thinking'、'glm-4.6::no-thinking'）
- `family`：模型家族（如 'gpt-4'、'claude-3'、'gemini'）。启用模型特定的优化和行为。不指定时默认为 'oai-compatible'。
- `baseUrl`：模型专属 Base URL。未提供时使用全局 `modelbridge.baseUrl`
- `context_length`：模型支持的上下文长度。默认为 128000
- `max_tokens`：最大生成 token 数（范围：[1, context_length]）。默认为 4096
- `max_completion_tokens`：最大生成 token 数（OpenAI 新标准参数）。若它会占用 `context_length` 的 25% 以上（使提示词空间不足），会被自动下调。
- `vision`：模型是否支持视觉能力。默认为 false
- `temperature`：采样温度（范围：[0, 2]）。控制模型输出的随机性：
  - **较低值（0.0-0.3）**：更集中、一致、确定。适合精确的代码生成、调试和需要准确性的任务。
  - **中等值（0.4-0.7）**：平衡创造性和结构性。适合架构设计和头脑风暴。
  - **较高值（0.7-2.0）**：更具创造性和多样性。适合开放式问题和解释。
  - **最佳实践**：设为 `0` 以与 GitHub Copilot 的默认确定性行为保持一致，获得一致的代码建议。启用思维链的模型建议设为 `1.0` 以确保思维机制的最佳性能。
- `top_p`：Top-p 采样值（范围：(0, 1]）。可选参数
- `top_k`：Top-k 采样值（范围：[1, ∞)）。可选参数
- `min_p`：最小概率阈值（范围：[0, 1]）。可选参数
- `frequency_penalty`：频率惩罚（范围：[-2, 2]）。可选参数
- `presence_penalty`：存在惩罚（范围：[-2, 2]）。可选参数
- `repetition_penalty`：重复惩罚（范围：(0, 2]）。可选参数
- `enable_thinking`：启用模型思维链和推理内容显示（非 OpenRouter 供应商）
- `thinking_budget`：思维链输出的最大 token 数。可选参数
- `reasoning`：OpenRouter 推理配置，包含以下选项：
  - `enabled`：启用推理功能（如不指定，将从 effort 或 max_tokens 推断）
  - `effort`：推理力度级别（high、medium、low、minimal、auto）
  - `exclude`：从最终响应中排除推理 token
  - `max_tokens`：推理的特定 token 限制（Anthropic 风格，作为 effort 的替代方案）
- `thinking`：Zai 供应商的思维链配置
  - `type`：设为 'enabled' 开启思维链，'disabled' 关闭思维链
- `reasoning_effort`：推理力度级别（OpenAI 推理配置）
- `headers`：发送到此模型供应商的自定义 HTTP 请求头（如 `{"X-API-Version": "v1", "X-Custom-Header": "value"}`）。将与默认请求头（Authorization、Content-Type、User-Agent）合并
- `extra`：额外请求体参数。
- `include_reasoning_in_request`：是否在发送给 API 的 assistant 消息中包含 reasoning_content。支持 deepseek-v3.2 及类似模型。
- `apiMode`：API 模式：'openai'（默认）对应 API（/chat/completions），'openai-responses' 对应 API（/responses），'ollama' 对应 API（/api/chat），'anthropic' 对应 API（/v1/messages），'gemini' 对应 API（/v1beta/models/{model}:streamGenerateContent?alt=sse）。
  - `'openai-responses'` 受 VS Code 的工具数量上限影响，见 [工具数量上限](#工具数量上限128-个工具)。
- `delay`：连续请求之间的模型专属延迟（毫秒）。未指定时回退到全局 `modelbridge.delay` 配置。
- `useForCommitGeneration`：是否用于 Git 提交信息生成。不支持 gemini apiMode。

## 工具数量上限（128 个工具）

VS Code 的 agent host 对 BYOK 的 `/responses` 代理路径写死了**每个请求最多 128 个工具**：

```js
var Gre = 128;
function ANe(request, limit = Gre) { /* 超过 limit 的工具会被裁掉 */ }
```

当会话提供的工具超过该数量时，VS Code 会静默丢弃多余的工具，并提示：

> The model only supports 128 tools, 27 tools were not provided to the model. `Configure Tools`

这个上限在 VS Code 内部，所以 `modelbridge.models` 和 `capabilities.toolCalling` 都改不了它
——扩展宿主会在 agent host 读取之前把 `toolCalling` 强制转成布尔值，而裁剪是无条件执行的。
该上限限制的是**工具个数**而不是 token，因此与 `context_length` 无关。

**解决办法：** 把工具总数控制在 128 以内，用
`chat.agentHost.copilot.modelCapabilityOverrides` 排除用不到的 MCP server：

```jsonc
"chat.agentHost.copilot.modelCapabilityOverrides": {
    "*": {
        "excludedTools": ["GitKraken/*", "luban/*", "blender/*"]
    }
}
```

模式按 MCP server 名匹配，且不区分大小写：

| 模式 | 匹配范围 |
| --- | --- |
| `server/*` | 该 MCP server 的全部工具 |
| `server/toolName` | 某个带命名空间的 MCP 工具 |
| `builtin:*` / `builtin:<name>` | VS Code 自身的运行时工具 |
| `custom:*` / `custom:<name>` | VS Code 注册给 SDK 的全部工具 |
| `*` | 以上三类来源全部 |

上面的键（`"*"`）是模型 id，写成 `"deepseek-flash"` 就只对单个模型生效。
`availableTools` 用法相同但属于白名单，`excludedTools` 优先级更高。
这两项都在会话启动或恢复时应用，因此改完需要重新加载窗口。

改完到 agent host 日志确认——工具数量装得下之后该警告就不再出现：

```
%APPDATA%\Code\logs\<timestamp>\agenthost.log
[ByokLmProxyService] ... sending 128 of 155 tools ... dropped 27 tool(s)
```

## 致谢

感谢所有贡献者。

- [原始项目](https://github.com/JohnnyZ93/oai-compatible-copilot) —— 本项目是遵循 MIT 协议的重命名分支。
- [Hugging Face Chat 扩展](https://github.com/huggingface/huggingface-vscode-chat)
- [VS Code Chat Provider API](https://code.visualstudio.com/api/extension-guides/ai/language-model-chat-provider)

## 支持 & 许可证
- 提交 Issue：https://github.com/ColaQAQ1024/model-bridge/issues
- 许可：MIT。原始作品 © 2025 Johnny Zhao；修改部分 © 2026 ColaQAQ1024。详见 [NOTICE](./NOTICE)。