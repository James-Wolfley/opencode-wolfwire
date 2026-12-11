# Wolfwire for OpenCode

Connect Wolfwire through OpenCode's normal provider login. The plugin discovers the active chat and image models and shows the capabilities advertised by Wolfwire, including reasoning levels and image sizes.

## Install the private preview

Use OpenCode V2 and Node.js 22 or newer. You need access to this GitHub repo and a separate Wolfwire API key.

On macOS or Linux, clone and build the plugin on the machine running the OpenCode server:

```sh
mkdir -p "$HOME/Projects"
git clone git@github.com:James-Wolfley/opencode-wolfwire.git "$HOME/Projects/opencode-wolfwire"
cd "$HOME/Projects/opencode-wolfwire"
npm ci --ignore-scripts
npm run build

config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
mkdir -p "$config_dir/plugins"
ln -s "$PWD" "$config_dir/plugins/opencode-wolfwire"
```

If you use GitHub CLI authentication over HTTPS, replace the `git clone` line with:

```sh
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' clone \
  https://github.com/James-Wolfley/opencode-wolfwire.git "$HOME/Projects/opencode-wolfwire"
```

OpenCode discovers the plugin from that directory. If you're already running OpenCode, reopen it so the server loads the plugin.

```sh
opencode auth login wolfwire --method key
```

Paste your Wolfwire API key at the prompt. You can also run `opencode auth login` or `/connect` and pick **Wolfwire**. Open `/models` and choose a `wolfwire/` model. No endpoint or provider JSON is needed. If OpenCode connects to a remote OpenCode server, install the plugin there.

Once the npm package is published, the install command will be `opencode plugin add opencode-wolfwire`. The private preview uses the clone instructions above.

## Model discovery

Wolfwire reads the authenticated `/v1/models` catalog on login, account changes, and once a minute. Available models depend on the active Wolfwire workload. The gateway's `model_info` field supplies reasoning choices, token limits, tools, and image capabilities. Older gateways still list models, with basic capabilities until they supply that metadata.

If the catalog stays empty, check that Wolfwire is reachable, your key is active, and a workload is running. Reconnect through OpenCode if you need to replace the key.

## Development

```sh
npm ci --ignore-scripts
npm test
npm pack --dry-run
```

Tests use synthetic data and never need a Wolfwire key. The npm file list includes compiled JavaScript, the entry point, and this README. It excludes tests and development tooling. The manifest blocks npm publishing during the private preview.

## Credentials and privacy

OpenCode manages the API key. The plugin uses it for authenticated discovery at the fixed Wolfwire HTTPS endpoint, rejects discovery redirects, and does not write keys, prompts, images, or catalog responses to disk. OpenCode's standard provider transport sends chat and image requests to Wolfwire. This plugin includes no telemetry.

Report a suspected credential leak privately to the maintainer. Do not paste keys or private request logs into issues.
