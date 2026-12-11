# Wolfwire for OpenCode

Connect Wolfwire through OpenCode's normal provider login. The plugin discovers the active chat and image models and shows the capabilities advertised by Wolfwire, including reasoning levels and image sizes.

## Install the private preview

Use OpenCode V2. The preview requires GitHub access to this private repo and a Wolfwire API key. On the machine running the OpenCode server, Git must already be able to authenticate to GitHub over HTTPS.

```sh
opencode plugin add git+https://github.com/James-Wolfley/opencode-wolfwire.git
opencode auth login wolfwire --method key
```

Paste your Wolfwire API key at the prompt. You can also use `/connect` and pick **Wolfwire**. Open `/models` and choose a `wolfwire/` model.

## Model discovery

Wolfwire reads the authenticated `/v1/models` catalog on login, account changes, and once a minute. Available models depend on the active Wolfwire workload. The gateway's `model_info` field supplies reasoning choices, token limits, tools, and image capabilities. Older gateways still list models, with basic capabilities until they supply that metadata.

If the catalog stays empty, check that Wolfwire is reachable, your key is active, and a workload is running. Reconnect through OpenCode if you need to replace the key.

## Development

```sh
npm ci --ignore-scripts
npm test
npm pack --dry-run
```

Tests use synthetic data and never need a Wolfwire key. Commit the updated `dist/` files when changing the source so OpenCode can install directly from Git with install scripts disabled. The package excludes tests and development tooling. The manifest blocks npm publishing during the private preview.

## Credentials and privacy

OpenCode manages the API key. The plugin uses it for authenticated discovery at the fixed Wolfwire HTTPS endpoint, rejects discovery redirects, and does not write keys, prompts, images, or catalog responses to disk. OpenCode's standard provider transport sends chat and image requests to Wolfwire. This plugin includes no telemetry.

Report a suspected credential leak privately to the maintainer. Do not paste keys or private request logs into issues.
