# Wolfwire for OpenCode

Connect Wolfwire through OpenCode's normal provider login. The plugin discovers the active chat and image models and shows the capabilities advertised by Wolfwire, including reasoning levels and image sizes.

## Install

Use OpenCode V2 and a Wolfwire API key. Install on the machine running the OpenCode server.

```sh
opencode plugin add git+https://github.com/James-Wolfley/opencode-wolfwire.git
opencode auth login wolfwire --method key
```

Leave **Endpoint URL** blank to use the public Wolfwire API, then paste your API key. You can also use `/connect` and pick **Wolfwire**. Open `/models` and choose a `wolfwire/` model.

### Use a different gateway

Set **Endpoint URL** when connecting to use your own HTTPS gateway. Enter its origin or full `/v1` base URL. To change the endpoint on an existing connection, reconnect with the same API key and enter the new URL.

```sh
opencode auth login wolfwire --method key --answer endpoint=https://gateway.example.com/v1
```

The endpoint is saved with the OpenCode connection and used for discovery, chat, and images. No provider JSON changes are needed.

## Model discovery

Wolfwire reads the authenticated `/v1/models` catalog on login, account changes, and once a minute. Available models depend on the active Wolfwire workload. The gateway's `model_info` field supplies reasoning choices, token limits, tools, and image capabilities. Older gateways still list models, with basic capabilities until they supply that metadata.

If the catalog stays empty, check that Wolfwire is reachable, your key is active, and a workload is running. Reconnect through OpenCode if you need to replace the key.

## Text to speech

The OpenCode plugin handles chat and images. It skips models marked `mode: speech` in either the catalog entry or `model_info`, so they won't appear as chat models in `/models`.

To generate speech, use an OpenAI-compatible TTS client with your gateway's `/v1` base URL and API key. Choose a speech model from the authenticated `GET /v1/models` response. For example, if your gateway hosts `s2-pro` and the `sunny` voice, set `WOLFWIRE_BASE_URL` to the HTTPS base URL ending in `/v1` and `WOLFWIRE_API_KEY` to your key, then run:

```sh
curl -fsS "$WOLFWIRE_BASE_URL/audio/speech" \
  -H "Authorization: Bearer $WOLFWIRE_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"model":"s2-pro","voice":"sunny","input":"Good morning!","response_format":"wav"}' \
  -o greeting.wav
```

Voice names depend on the gateway. Use the same configured voice on each request for a consistent speaker. When the speech model is busy, the gateway can queue requests. If the queue fills, wait before retrying an HTTP `429`.

## Development

```sh
npm ci --ignore-scripts
npm test
npm pack --dry-run
```

Tests use synthetic data and never need a Wolfwire key. Commit the updated `dist/` files when changing the source so OpenCode can install directly from Git with install scripts disabled. The package excludes tests and development tooling. The plugin is distributed through GitHub.

## Credentials and privacy

OpenCode manages the API key. The key is sent to the HTTPS endpoint you select, so use a gateway you trust. The plugin rejects discovery redirects and does not write keys, prompts, images, or catalog responses to disk. OpenCode's standard provider transport sends chat and image requests to the same endpoint. This plugin includes no telemetry.

Report a suspected credential leak privately to the maintainer. Do not paste keys or private request logs into issues.
