# Wolfwire for OpenCode

Connect Wolfwire through OpenCode's normal provider login. The plugin discovers chat, image, and speech models, including reasoning levels, image sizes, and named voices.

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

The endpoint is saved with the OpenCode connection and used for discovery, chat, images, and speech. No provider JSON changes are needed.

## Model discovery

Wolfwire reads the authenticated `/v1/models?include=voices` catalog on login, account changes, and once a minute. Available models depend on the active Wolfwire workload. The gateway's `model_info` field supplies reasoning choices, token limits, tools, image capabilities, and voices. Older gateways still list models, with basic capabilities until they supply that metadata.

If the catalog stays empty, check that Wolfwire is reachable, your key is active, and a workload is running. Reconnect through OpenCode if you need to replace the key.

## Usage and limits

While connected, these read-only slash commands use the active Wolfwire
connection and HTTPS endpoint:

- `/wolfwire usage` shows all-time requests, input/output/cached tokens, images,
  speech requests, cost in USD, priced requests, and unpriced request count for
  the current key. Cost is shown as the gateway's exact decimal string.
  `requests` includes errors and cancellations; `priced_requests` is the
  gateway's count of priced requests out of that total. `unpriced_requests`
  counts only completed successes with missing measurements; they are not free
  and are excluded from the cost total. If there are unpriced successes and no
  priced requests, cost is shown as `Unpriced`.
- `/wolfwire limits` shows concurrency, images per minute, and shared
  concurrency. A `0` concurrency or shared concurrency value uses the profile's
  capacity; `0` images per minute means unlimited.

The commands send `GET /v1/me/usage` and `GET /v1/me/limits` with the active key
as a bearer token, reject redirects, make no model request, and never include
credentials or response bodies in errors. Responses are scoped to the current
key; scheduling priority is not requested or shown. If the gateway does not
provide these endpoints, the command reports the HTTP failure without printing
its response body.

OpenCode's plugin command API has no direct command output channel: a command's
`execute` callback returns no value to the session. Wolfwire therefore posts
the result as a synthetic transcript notice with `resume: false`, which does not
start the assistant or make a model request. That notice remains part of the
session and is visible to later model turns, which is a host API limitation.

## Text to speech

While a speech model is active, ask OpenCode:

> List the Wolfwire voices. Use sunny to say "Good morning!" and save a WAV.

`wolfwire_voices` reads the current voice library. `wolfwire_speech` takes
`model`, `voice`, `text`, and an optional integer `seed`. It checks the voice
again before sending text, then returns a file attachment and the path to a
new `speech-<uuid>.wav` in the working directory on the OpenCode server.
The tools use your active Wolfwire login. A gateway must provide named voices
in `model_info.voices` for these tools to synthesize speech.

The provider registers `mode: speech` entries as speech models with a variant
per voice. Use the tools from a tool-capable chat model. OpenCode's realtime
voice sessions use a different protocol.

### Other TTS clients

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

OpenCode manages the API key. The key is sent to the HTTPS endpoint you select, so use a gateway you trust. The plugin rejects discovery and speech redirects. It writes generated WAV files to the working directory. OpenCode's standard provider transport sends chat and image requests to the same endpoint. This plugin includes no telemetry.

Report a suspected credential leak privately to the maintainer. Do not paste keys or private request logs into issues.
