# Pi Extensions

Extensions for [Pi](https://pi.dev/). Each extension can be enabled independently.

## Extensions

- [`agent-guard.ts`](docs/usage.md#agent-guard) - Checks shell, file, and search tool calls with [Agent Guard](https://github.com/Entwining/agent-guard) before they run. A rejected or failed check blocks the call.
- [`bash-timeout.ts`](docs/usage.md#bash-timeout) - Sets a timeout of 30 minutes on a `bash` call when the model set none. A timeout the model sets is kept.
- [`inline-skill-invocation.ts`](docs/usage.md#inline-skill-invocation) - Completes and highlights `/skill-name` inside an interactive prompt. The first mention outside code invokes the skill through Pi; other mentions are named to the model, which decides whether to use them.
- [`quote-selection.ts`](docs/usage.md#quote-selection) - In fullscreen Pi, Alt+Shift+Q adds the text selected with the mouse to the prompt as a Markdown quote.
- [`sandbox.ts`](docs/usage.md#os-sandbox) - Runs the `bash` tool and `!` commands inside a macOS Seatbelt sandbox built with [Sandbox Runtime](https://github.com/anthropics/sandbox-runtime), and holds `write` and `edit` to the same write policy. A `bash` call runs outside it only when [the policy excludes its command](docs/usage.md#excluded-commands), or after you approve that command or [auto review](docs/usage.md#auto-review) allows it. Pi and its other extensions stay outside it.
- [`session-id-footer.ts`](docs/usage.md#session-footer) - Adds the session ID below the working directory, keeping Pi's statistics and extension statuses.
- [`strip-reasoning-filler.ts`](docs/usage.md#deepseek-reasoning) - For DeepSeek models, removes interjections and repeated standalone filler from the reasoning replayed in a request. The recorded transcript is preserved.

## Install

```sh
pi install git:github.com/Entwining/pi-extensions
```

This loads every extension in the package. `agent-guard.ts` requires Apple Silicon macOS and Agent Guard installed through Homebrew. Without it, every guarded tool call is blocked; [disable that extension or select only the extensions you need](docs/setup.md#install). `sandbox.ts` requires macOS and [a sandbox policy](docs/usage.md#os-sandbox). Without them, print and JSON runs exit before the first prompt, and interactive and RPC sessions block shell commands, `write`, and `edit`.

[Updates follow the default branch unless you pin a Git tag or commit](docs/setup.md#update). The package is distributed through Git, not npm.

## Limits

`inline-skill-invocation.ts` replaces Pi's editor and `session-id-footer.ts` its footer. Other extensions replacing the same components can affect their composition. `strip-reasoning-filler.ts` depends on the provider's `reasoning_details` format.

## Development

Contributors [run the repository checks and try changes in a local Pi session](docs/development.md). [AGENTS.md](AGENTS.md) defines the runtime, test, release, and dependency constraints for changes.

Pi Extensions is released under the [MIT License](LICENSE).
