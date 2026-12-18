# Pi Extensions

Install these [Pi](https://pi.dev/) extensions as one Git package and choose which ones to load.

## Extensions

- [`agent-guard.ts`](docs/usage.md#agent-guard) checks shell, file, and search tool calls with Agent Guard.
- [`bash-timeout.ts`](docs/usage.md#bash-timeout) sets a 30-minute default for `bash` calls.
- [`inline-skill-invocation.ts`](docs/usage.md#inline-skill-invocation) lets you invoke a skill with `/skill-name` inside a prompt.
- [`quote-selection.ts`](docs/usage.md#quote-selection) quotes a mouse selection into the prompt in fullscreen Pi.
- [`sandbox.ts`](docs/usage.md#os-sandbox) runs shell commands under macOS Seatbelt, checks file writes, and reviews requests to run `bash` outside the sandbox.
- [`session-id-footer.ts`](docs/usage.md#session-footer) adds the session ID to Pi's footer.
- [`strip-reasoning-filler.ts`](docs/usage.md#deepseek-reasoning) trims repetitive reasoning replayed to DeepSeek models.

## Install

Pi loads every extension by default. Two extensions need setup before your first session.

- [Install Agent Guard through Homebrew](https://github.com/Entwining/agent-guard/blob/main/docs/setup.md#install) on Apple Silicon macOS. If it cannot run, `agent-guard.ts` blocks every tool call it checks.
- `sandbox.ts` needs macOS and a [sandbox policy](docs/setup.md#sandbox-policy). If it cannot start, print and JSON runs exit before the first model turn. Interactive and RPC sessions [restrict commands and file writes](docs/usage.md#startup-failure).

```sh
pi install git:github.com/Entwining/pi-extensions
```

If you only want some extensions, [select them with `pi config`](docs/setup.md#install) before starting Pi. [Pin a Git tag or commit](docs/setup.md#update) to stay on a specific version across updates.

## Development

Contributors can [test a local checkout in Pi](docs/development.md#try-a-local-checkout) before submitting a change. Pi Extensions is released under the [MIT License](LICENSE).
