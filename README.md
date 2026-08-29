# dsh-custom-models

Manual custom provider and model configuration for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

The plugin adds a **single** Models section to the existing DSH Settings page. It is designed for people who want to configure providers in the GUI instead of sending provider configuration through an assistant tool call.

## Features

- Add, edit, and remove custom providers from **Settings → Models**.
- Configure provider route id, display name, base URL, and API protocol.
- Add one or more models per provider.
- Configure per-model context window and maximum output tokens.
- Select text and/or image input modalities.
- Configure reasoning levels and their provider wire values.
- Keep API keys in the DSH credentials store instead of returning them through the UI or model context.
- Uses the existing `llm-pi-ai` settings namespace and the existing Models settings page.
- Does not create a second settings tab.

Supported protocols:

- `openai-completions`
- `openai-responses`
- `azure-openai-responses`
- `openai-codex-responses`
- `anthropic-messages`
- `bedrock-converse-stream`

Supported input modalities in the current DSH catalog:

- `text`
- `image`

Supported reasoning levels:

- `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`

## Install

Install from this public repository into the DSH `web` profile:

```sh
dsh plugin --profile web add https://github.com/Mafsolin/dsh-custom-models.git
dsh web
```

If DSH is already running, restart the profile after installing the plugin.

For local development:

```sh
git clone https://github.com/Mafsolin/dsh-custom-models.git
cd dsh-custom-models
dsh plugin --profile web add .
dsh web
```

## Use

1. Open **Settings → Models**.
2. Click **Add provider**.
3. Enter a lowercase route id, for example `local-gateway`.
4. Enter the provider base URL and choose the protocol.
5. Add at least one model.
6. Set context window, max output tokens, input modalities, and reasoning wire values.
7. Optionally enter an API key. The key is stored through DSH credentials and is not displayed back.
8. Click **Save**.

When editing an existing provider, leaving the API key field empty keeps its existing managed credential.

## Package layout

```text
package.json          DSH package metadata and browser/Bundle declarations
cordis.patch.yml      Profile patch that inserts the plugin
src/index.js          Host settings and credential integration
src/client.js         Browser Settings → Models UI
LICENSE               MIT license
README.md             This documentation
```

## Development notes

This repository intentionally contains source JavaScript rather than a generated bundle. DSH loads `src/index.js` and `src/client.js` directly through the package exports. The code uses plain JavaScript and React `createElement` so it can run in the dynamic DSH package environment without a TypeScript or JSX transform. The runtime's package loader resolves the peer services from the DSH installation; do not copy a second DSH dependency tree into the profile.

The plugin is compatible with DSH's existing Settings and Credentials services. It writes a provider profile as a plain JSON settings patch and uses revision fencing to avoid silently overwriting a concurrent edit.

## Security

- API keys are never returned by the list handler.
- API keys are stored in DSH credentials under a provider-derived reference such as `LOCAL_GATEWAY_API_KEY`.
- Do not commit API keys, `settings.yaml`, or local credentials to this repository.
- Review plugin code before installing third-party packages into a DSH profile.

## License

MIT. See [LICENSE](./LICENSE).
