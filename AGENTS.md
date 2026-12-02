# AGENTS.md

This file provides guidance to agents when working with code in this repository.

## Build/Test/Lint Commands
```bash
npm run compile        # Build TypeScript
npm run watch          # Build in watch mode
npm run lint           # Run ESLint
npm run format         # Format with Prettier
npm run test           # Run tests (compile + vscode-test)
npm run build          # Package extension to .vsix
npm run download-api   # Download VS Code proposed API types (required after vscode.d.ts updates)
```

## Architecture
- **Entry**: `src/extension.ts` - registers `HuggingFaceChatModelProvider` under vendor id `modelbridge`
- **Core Provider**: `src/provider.ts` - implements `LanguageModelChatProvider` interface
- **API Providers**: `src/openai/`, `src/ollama/`, `src/anthropic/`, `src/gemini/` - each handles provider-specific API
- **Console UI**: `assets/configView/configView.{html,css,js}` - tabbed webview; every element id in the HTML is consumed by the untyped `configView.js`, so keep them in sync when editing the markup

## Branding
- Product name: **Model Bridge**; extension id `ColaQAQ1024.model-bridge`; vendor id and setting prefix `modelbridge`
- Swap `ColaQAQ1024` / `ColaQAQ1024` placeholders before publishing (package.json, `src/versionManager.ts`, READMEs)
- Original MIT work © 2025 Johnny Zhao; see `NOTICE`

## Key Conventions
- Uses VS Code proposed API `chatProvider` - types in `src/vscode.proposed.*.d.ts`
- API keys stored via `vscode.SecretStorage` with keys `modelbridge.apiKey` or `modelbridge.apiKey.{provider}`
- Model config via `modelbridge.models` setting (see `src/types.ts` for `HFModelItem`)
- Supports multi-provider: same model can have different `configId` for different settings

## Code Style (from eslint.config.mjs)
- Semicolons required (`@stylistic/semi`)
- Curly braces required (`curly`)
- Unused vars with `_` prefix are ignored
- Use `\t` indentation (`@stylistic/indent`)
- Double quotes for strings (`@stylistic/quotes`)
