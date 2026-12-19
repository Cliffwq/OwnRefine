# Deploy OwnRefine to **this recipient’s** ChatGPT Sites
If the user asks to deploy this project, treat it as a new, independent, **owner-private** Site including its own MCP plugin unless they explicitly identify an existing instance to update. Read [the complete first-install runbook](docs/first-sites-deploy.md), then perform it with the native Sites and plugin-management tools. Do not stop at a plan. For ordinary development, keep unrelated changes separate.

- Use a new empty native Site checkout, the recipient’s own signed-in ChatGPT identity, new D1/R2 and newly generated secret. Never target a pre-existing Site as an installation shortcut, change visibility, import old storage, reuse credentials, or embed author information in config.
- Build from the chosen Git commit or verified distribution ZIP. Run the source tests with Node 24, stage the public, pinned TeX runtime, and **install it**. A published landing page with an empty runtime bucket is not finished.
- Report browser PDF compilation, plugin creation, installation, discovery and actual tool calls separately. Never fabricate a passing result. The user performs any required platform login/install click.
- Do not contact anyone or grant repository access for the user. A private GitHub link alone is not access. If an instance is already installed and an update is requested, preserve its identity, data and audience; do not run the blank-site initializer on it.

## Repository language

Write documentation, code, comments, tests, CLI output and MCP descriptions in English. Keep Simplified Chinese in README.zh-CN.md and the client i18n layer only. Use English UI strings as translation keys and add their translations to client/i18n/zh-CN.mjs. Preserve user content, paths and manuscript text verbatim.

## Repository privacy

Use a GitHub noreply address for both author and committer. Check both identities before committing. Use synthetic examples only. Keep personal filenames, project names, deployment identifiers, release logs and private data outside Git. Submit changes through a pull request and leave merging to the owner.
