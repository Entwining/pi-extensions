# Install and update

## Install

After [installing the package from Git](../README.md#install), run `pi config` to disable any extensions you don't want. If you keep `agent-guard.ts`, check that Homebrew installed the executable at `/opt/homebrew/opt/agent-guard/bin/agent-guard`. If you keep `sandbox.ts`, [create its policy](#sandbox-policy) before starting Pi.

To select extensions in settings, replace just this package's entry in `~/.pi/agent/settings.json` with a [package filter](https://pi.dev/docs/latest/packages#select-package-resources). This example loads only inline skill invocation and the session footer.

```json
{
  "packages": [
    {
      "source": "git:github.com/Entwining/pi-extensions",
      "extensions": ["extensions/inline-skill-invocation.ts", "extensions/session-id-footer.ts"]
    }
  ]
}
```

In an open session, run [`/reload`](https://pi.dev/docs/latest/slash-commands) to apply the selection.

## Sandbox policy

Create `~/.pi/agent/extensions/sandbox.json`. If you set `PI_CODING_AGENT_DIR` or pass `--agent-dir`, Pi looks for `settings.json` and `extensions/sandbox.json` under that directory instead. The CLI flag takes precedence.

The extension validates the file with the [Sandbox Runtime schema](https://github.com/anthropics/sandbox-runtime#configuration) pinned by this package. This minimal policy includes all five required lists.

```json
{
  "network": { "allowedDomains": [], "deniedDomains": [] },
  "filesystem": { "denyRead": [], "allowWrite": [], "denyWrite": [] }
}
```

- The example blocks all domains through the proxy. To allow a domain, add it to `network.allowedDomains`. [Sandbox Runtime's network settings](https://github.com/anthropics/sandbox-runtime/tree/v0.0.84#network-configuration) cover request filtering and local connections, including `network.allowLocalBinding` and `network.allowUnixSockets`.
- The example adds no read restrictions. List sensitive paths in `denyRead` and exceptions in `filesystem.allowRead`. Use absolute paths or paths starting with `~`.
- An empty `allowWrite` still leaves [the working directory and other session paths writable](usage.md#writable-and-protected-paths). Add paths for tools that need to write elsewhere. `denyWrite` takes precedence. The extension rejects `filesystem.disabled: true` because it would let commands rewrite the policy itself.

Leave `default` and `filesystem.default` unset or set them to `"deny"`. The extension rejects `"allow"` for either setting to keep [write restrictions](usage.md#writable-and-protected-paths) in effect.

Optional settings keep Sandbox Runtime's defaults except for the permissions and restrictions the extension adds. To let a program run outside Seatbelt without asking, add a top-level [`excludedCommands` list](usage.md#excluded-commands). Only exclude commands you trust with every argument the model could supply.

Restart Pi after editing the file. The extension reads it on each sandbox start.

## Update

```sh
pi update git:github.com/Entwining/pi-extensions
```

The unversioned source follows the repository's default branch. To stay on a release, append its tag to the configured source, for example `git:github.com/Entwining/pi-extensions@v0.0.1`. [Pi keeps configured tags and commits](https://pi.dev/docs/latest/packages#choose-a-source) when you update. [GitHub Releases](https://github.com/Entwining/pi-extensions/releases) lists the changes in each version.
