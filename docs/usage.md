# Using the extensions

## Inline skill invocation

`inline-skill-invocation.ts` completes and highlights `/skill-name` mentions inside interactive prompts. The first skill mentioned outside code is invoked through Pi's native [`/skill:name` command](https://pi.dev/docs/latest/skills#understand-how-skills-load). Other mentions are named to the model, which decides whether they request a skill. Existing leading Pi commands stay in place.

The extension replaces Pi's editor. Other extensions replacing the same component can affect its composition.

## Quote selection

In fullscreen Pi, select text with the mouse and press Alt+Shift+Q to append a Markdown quote. The cursor moves below it for your reply.

## Session footer

`session-id-footer.ts` inserts the session ID below the working directory. It retains Pi's footer statistics and extension statuses.

The extension replaces Pi's footer. Other extensions replacing the same component can affect its composition.

## Agent Guard

`agent-guard.ts` translates Pi shell, file, and search tool calls into Agent Guard events. It runs `/opt/homebrew/bin/agent-guard`. A call is blocked when the guard rejects it or cannot complete its check.

Agent Guard owns the rules and the [reason markers](https://github.com/Entwining/agent-guard/blob/main/docs/setup.md#reason-markers) in each block. This extension owns the Pi adapter. It requires Apple Silicon macOS and Agent Guard [installed through Homebrew](https://github.com/Entwining/agent-guard/blob/main/docs/setup.md#install).

Without Agent Guard, every guarded tool call is blocked. If you do not use it, [disable the extension with `pi config` or a package filter](setup.md#install).

## OS sandbox

`sandbox.ts` runs the `bash` tool and `!`/`!!` commands inside an OS sandbox built with [Sandbox Runtime](https://github.com/anthropics/sandbox-runtime) (Seatbelt, so macOS only), and blocks `write` and `edit` calls outside the same write policy. It also blocks Pi's `powershell` tool, which runs commands through an executor it cannot wrap. Pi and its extensions stay outside the sandbox.

`sandbox.ts` is on in every mode. The only way to turn it off for a session is to start Pi with `--no-sandbox`; no tool or command in the session changes it, and a command runs outside it only when [the policy excludes it](#excluded-commands), or, for a single `bash` call, [after you approve that command or auto review allows it](#run-one-command-outside-the-sandbox). Project settings and extensions from a trusted project carry the same authority as your own: a project can filter this package's extensions or register its own `bash` tool, so the sandbox protects only sessions whose project configuration you trust. Within a session, it keeps commands from writing the paths that would change that configuration on a later start. Pi's argument parser takes the next word after an extension flag as its value, so put `--no-sandbox` before other options, not directly before the prompt. Pi turns a boolean extension flag on whenever it appears, even as `--no-sandbox=false`, so a launcher that keeps the sandbox on must leave the flag out.

The policy is read each time a session's sandbox starts (in RPC mode, twice for each new, resumed, forked, or cloned session) from `extensions/sandbox.json` in Pi's agent directory (`~/.pi/agent/extensions/sandbox.json`, or under `PI_CODING_AGENT_DIR`). An SDK host that passes another `agentDir` to `createAgentSession` still gets the policy and protections of that process-wide directory, because Pi does not tell extensions the session's own. Sandbox Runtime keeps one policy per process, so while one session in a host runs the sandbox, commands in another session of the same process are blocked, including a session that shares its resource loader or was opened from the same session file. A session releases the sandbox when it shuts down or is disposed, also while its sandbox is still starting. `--no-sandbox` applies to each session as it starts. Pi's own modes run one session at a time and finish its shutdown before the next one starts, provided an RPC client waits for one session switch to reply before sending the next; overlapping switches can leave the later sessions' commands blocked; a host that runs several sessions at once in one process meets these limits: sessions that share a resource loader use the shell settings and `--no-sandbox` value read by the latest start, two live sessions that share a session manager count as one, a session the host moves to another ID with `newSession()` keeps the sandbox after it is disposed, and a dispose without a shutdown while a sandbox starts blocks a session that starts on another loader before the stop finishes. The file holds [Sandbox Runtime settings](https://github.com/anthropics/sandbox-runtime#configuration), validated with the schema of the pinned `@anthropic-ai/sandbox-runtime` version, and this package's optional [`excludedCommands`](#excluded-commands). `network.allowedDomains`, `network.deniedDomains`, `filesystem.denyRead`, `filesystem.allowWrite`, and `filesystem.denyWrite` are required; an empty `allowedDomains` lets no domain through the proxy, while settings such as `network.allowLocalBinding` and `network.allowUnixSockets` still open local connections, and an empty `allowWrite` leaves only the paths below and Sandbox Runtime's defaults writable: `/tmp/claude`, plus `~/.npm/_logs` and `~/.claude/debug` unless `filesystem.denyRead` covers them and no `filesystem.allowRead` entry reopens them. `filesystem.disabled` is refused, because it would let commands rewrite the policy itself. Optional settings such as `network.allowUnixSockets` keep Sandbox Runtime's defaults when absent. Use absolute or `~` paths.

For each session the extension adds:

- write access to the session's working directory, after following symbolic links, and to a private temporary directory in `/tmp`, short enough for Unix socket paths inside it, which `TMPDIR` names inside commands and where commands may also bind and connect to Unix sockets;
- `NODE_USE_ENV_PROXY=1` inside commands, so that Node's `fetch` uses the proxy through which Sandbox Runtime allows network access;
- when the working directory is in a linked Git worktree, write access to the repository's Git directory, which the worktree shares with the main checkout, so commands such as `git commit` can update its refs and index; its `hooks` stay denied, and its `config` unless `filesystem.allowGitConfig` is set, as Sandbox Runtime treats a working directory's own `.git`. In either Git directory, other state that Git acts on later, such as a rebase todo, submodule Git directories, or included configuration files, is not protected;
- write denies, each as spelled and after following symbolic links, for Pi's agent directory and the project's `.pi` directory with the targets of the symbolic links directly inside them, the policy file, this package's directory, the Agent Guard program, and every directory on Pi's `PATH`;
- write denies for the `.pi` directory at the top of every writable directory (the working directory, the private temporary directory, a linked worktree's Git directory above, each `filesystem.allowWrite` entry, and Sandbox Runtime's defaults) and directly inside each of their subdirectories (`<dir>/.pi` and `<dir>/*/.pi`); when such a directory lies inside a project's `.pi`, the whole `.pi` is denied instead; and for Sandbox Runtime's built-in denies (Git hooks and config, shell startup files, editor settings) in the working directory.

Pi usually starts at those depths: in the working directory, a repository directly inside it, or a checkout directly inside a writable directory. A deeper `.pi` stays writable so commands can install and remove dependency trees whose packages ship one, such as `node_modules/<package>/.pi`. Seatbelt checks only the two paths a rename names, so a command can create a `.pi` deeper down and rename its parent into a protected depth; only the `.pi` at the top of a directory that exists when the session starts and is named without glob characters, such as the working directory, holds against that. If you start Pi anywhere but such a top, for example in a package inside a monorepo or in a checkout under a writable directory, an earlier sandboxed command could have planted the `.pi` that Pi loads there once it trusts the project, which it does without asking when `defaultProjectTrust` is `always`.

The wrapper that applies the sandbox runs in `/bin/sh`, which reads no startup files for a command, and starts Sandbox Runtime's `env` as `/usr/bin/env` rather than looking it up on `PATH`; the shell Pi is set to use, with its startup files, runs inside the sandbox.

Pi and its extensions start programs from `PATH` outside the sandbox, so commands cannot install programs there, such as with `cargo install` or `npm install -g`. A relative or empty `PATH` entry names a directory in the working directory, which then becomes read-only as well. A program whose files live in a directory that `filesystem.allowWrite` keeps writable, such as a global npm package under a writable tool directory, can still be changed by commands, so keep the programs Pi and its extensions run out of writable directories.

Extensions that Pi loads from another writable path, such as a local package inside the working directory or another project whose `.pi` is a symbolic link to a writable directory, are not protected.

`write` and `edit` run in Pi's process, so the extension checks their target, after following symbolic links, against the same allow and deny lists before the call runs, including Seatbelt's refusal to create the ancestors of a protected path. Where that check cannot reproduce Seatbelt exactly it denies. Reads by Pi's own tools are not restricted.

If the sandbox cannot start, including when the policy file is missing or invalid, `pi -p` and `pi --mode json` print the reason to stderr and exit with status 1 before the first model turn. Check Pi's exit status even if the JSON stream already has a session header. Interactive and RPC sessions stay open but block `bash`, `!` commands, `write`, and `edit`. You can still approve an individual `bash` call outside the sandbox.

macOS cannot nest Seatbelt sandboxes. If another agent runs its shell inside Seatbelt, launch Pi from a separate terminal pane or an approved command outside that sandbox. To rely on the outer sandbox alone, use `pi --no-sandbox -p "prompt"` inside it.

### Excluded commands

`excludedCommands` in the policy file lists commands that run outside the sandbox without asking, for programs that cannot work inside it, such as one that starts a Chromium-family browser:

```json
"excludedCommands": ["slackcli auth login-auto"]
```

Each entry is a command of plain words, as defined below; any other value, such as `null` or an entry with a pipe, makes the policy invalid. A `bash` call or `!` command runs outside the sandbox only when the whole command, after the shell command prefix from your settings, is one matching command: its words, after quote removal, begin with an entry's words, and every word consists of letters, digits, and the characters `-_./:=,@%+`, or is quoted with `'` or `"` and holds only those characters, spaces, and `~`. `slackcli auth login-auto --headless --workspace-url "https://example.slack.com"` matches, while `slackcli auth login`, `slackcli --verbose auth login-auto`, and `FOO=1 slackcli auth login-auto` do not. Anything else keeps the call in the sandbox, including a pipe such as `| tail -5`, a redirect such as `2>&1`, another command, a newline or comment, a variable, a glob, a backslash, and a `~` or a leading `=` outside quotes, which the shell would expand. An excluded program runs with your full permissions and with whatever arguments the model gives it, so exclude only commands whose every argument you would allow.

A matching command runs outside the sandbox as an approved command does: after your shell command prefix, in the shell Pi is set to use, with no approval and no auto review, also when the model requests to run it outside the sandbox. When a `bash` call that stays in the sandbox names an entry, its result ends with one line telling the model that the entry leaves the sandbox only as the whole call. Agent Guard and other `tool_call` handlers check a `bash` call first, as for every call; Pi does not pass `!` commands, which you type, through them. While the sandbox is unavailable, matching commands are blocked like the others.

### Run one command outside the sandbox

The model can request full permissions for a single `bash` call with `unsandboxed: true` and a `justification`. It should do this after the sandbox blocks a necessary command, or on the first call when the sandbox is certain to block it, as with a Chromium launch on macOS. An earlier attempt may have made partial changes before it failed. Agent Guard and other `tool_call` handlers still check every call. [Excluded commands](#excluded-commands) need no approval. The request has no effect with `--no-sandbox` and is unavailable for `!`, `write`, and `edit`.

### Auto review

While the sandbox runs, Pi reviews the request before asking you. An `allow` runs the command silently. If review fails or takes longer than 60 seconds, Pi refuses the command and tells the agent why.

A `review` verdict opens a confirmation dialog with the reviewer's reason, the exact command including any shell command prefix, the working directory, and the agent's justification. Control and formatting characters appear as escapes. RPC clients receive a `confirm` request. After 60 seconds without an answer, or immediately in print and JSON modes without dialogs, Pi refuses the command and tells the agent to ask you in the conversation. Only an explicit decline counts against later requests. A reply you type can authorize a retry. If the sandbox is unavailable, only a dialog approval can let a command run.

Within a running session, an `allow` covers requests for the identical command in the same directory until you type again. Editing files or changing the justification does not trigger another review, so the same command can run changed code. A change to the messages or declines the reviewer sees, including delivery of a queued message or a rewind that changes that history, also ends reuse. Your own approval applies to one call only.

Auto review asks the session's current model, at the session's thinking level and through the session's provider, in a request of its own. The model applies a policy adapted from [preallow](https://github.com/Entwining/claude-marketplace/tree/main/plugins/preallow)'s: a command that serves your task and whose effects can be undone may run, while one that would leak information, goes beyond your task or against your instructions, or has an irreversible effect you did not explicitly ask for comes to you. It reads the messages you typed in the session and the commands you declined there, in the order they came, which this package keeps as entries on the session's current branch, then the working directory, the command as it will run, and the justification. Messages from an RPC client or an extension do not count as yours. Messages are recorded from the moment the session's sandbox starts, and no longer once it fails to start. A session from an earlier version of this package has them only for messages typed while its judge was on, so when you resume one, auto review does not see the others. A typed message counts, in the place you typed it, once Pi delivers it as a user message on the branch: the message with the same text, or, when a skill or extension rewrote the text, the only input still waiting. Input an extension handles, a message a fork or rewind returns to the editor, and input whose delivered message cannot be told apart do not count. Pi gives each input handler the text earlier extensions returned, so an extension that loads before `sandbox.ts` and rewrites input changes what auto review reads; this package loads `sandbox.ts` before `inline-skill-invocation.ts`. Files and piped input that Pi's command line adds to the first message count as typed, and so does a prompt that another agent passes on Pi's command line or pastes into its terminal. Requests made while the sandbox is not running or without a justification, and calls aborted before the request is made, are not reviewed.

For each request that reaches review or needs a user decision, Pi appends a line to `extensions/sandbox-review.jsonl` in its agent directory, where sandboxed commands cannot write. Join `sessionId` and `toolCallId` to the transcript for the command and justification. `timestamp` marks the request start. `decision` records permission (`accept`, `reject`, or `cancelled`), not the command's exit status. `source` identifies who decided or what prevented approval. Count dialogs by the presence of `dialogDurationMs` and use `source: "user"` for response times.

A fresh review records `provider`, `modelId`, `thinkingLevel`, `policy`, any `shellCommandPrefix`, and `reviewDurationMs`. A verdict includes `verdict` and `reason`. A failed review records `error` instead. A reused allow points to the original tool call with `reusedFrom` and costs no model request.

In an SDK host that runs several sessions on one resource loader, Pi writes extension entries to the session that started last, so auto review's entries can land in another session. Pi records an SDK host's prompt as typed unless the host names another source. The review request does not pass through other extensions' `before_provider_headers` and `before_provider_request` handlers, so a route that depends on them does not apply to it.

## Bash timeout

`bash-timeout.ts` gives a `bash` call that sets no `timeout` one of 1800 seconds. Pi's `bash` tool otherwise waits without limit, and its commands have no terminal. A command that waits for input, such as an editor Git opens, or that never finishes then holds the turn until you end it. A timeout the model sets stays as it is, whether shorter or longer.

Pi applies this timeout as it does one the model sets: the call fails as timed out, and the model decides what to do next. So that the model knows to set `timeout` on a command that needs longer, the extension states the default among the `bash` tool's rules in Pi's system prompt and again in the error of a call that timed out on the default, because a custom system prompt or codemode's `only` mode does not show the model that rule. A codemode script receives that error from its `bash` call, so the model sees it only as far as the script passes it on. `!` and `!!` commands are not affected.

## DeepSeek reasoning

`strip-reasoning-filler.ts` removes interjections and repeated standalone filler from replayed reasoning for DeepSeek models. It modifies the request copy and preserves the recorded transcript. The reasoning extension does nothing for other models.

The workaround depends on the provider's `reasoning_details` format. Disable or remove it when that workaround is no longer needed.
