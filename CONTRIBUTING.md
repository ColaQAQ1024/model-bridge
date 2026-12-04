# Contributing Guide

Thanks for taking the time to start contributing. This guide will help you get started with the project.

Also the project welcome serious and willing maintainers.

## How to contribute?

### Creating an Issue

For anything else than a typo or a bug fix, please raise an issue to discuss your proposal before submitting any code.

### License for contributions

As the copyright owner, you agree to license your contributions under an irrevocable MIT license.

### For Developers: Creating a Pull Request

**Requirements:**
- VS Code 1.104.0 or higher.
- Node.js 22.
- Your OpenAI-compatible provider API key.

```bash
git clone https://github.com/ColaQAQ1024/model-bridge
cd model-bridge
npm install
npm run compile
```
Press F5 to launch an Extension Development Host.

**Common scripts:**
- Build: `npm run compile`
- Watch: `npm run watch`
- Lint: `npm run lint`
- Format: `npm run format`

### Tests

You should use your own OpenAI-compatible provider API key for test.

## Releasing

Only the `ColaQAQ1024` publisher can release. Two channels are used:

**1. GitHub Release** — the primary install path. Build locally and attach the VSIX:

```bash
npm version <version> --no-git-tag-version   # keep package.json and CHANGELOG.md in sync
npm ci && npm test && npm run compile
npx @vscode/vsce@4.0.0 package -o model-bridge-<version>.vsix
git commit -am "release: v<version>" && git push
```

Then create the `v<version>` tag and release on GitHub and upload
`model-bridge-<version>.vsix` as an asset. `vsce package` accepts the VSIX only
after `--allow-proposed-apis` was enforced at publish time in vsce 4, so leave that
flag off during packaging.

**2. VS Code Marketplace** — driven by `.github/workflows/release.yml`, which runs
on pushes to `release/<version>` or by manual dispatch. It requires a repository
secret named `MARKETPLACE_TOKEN`: an Azure DevOps PAT for the `ColaQAQ1024`
publisher with the **Marketplace → Manage** scope. Without that secret the publish
job fails with an explicit message rather than silently skipping.