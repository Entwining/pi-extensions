# Using the extensions

## Inline skill invocation

In the interactive editor, type part of a skill name after a slash, as in `Please /rev`. The editor offers completions and highlights known skills. A mention can start the prompt or follow whitespace or CJK punctuation. A slash in a path such as `src/review` does not count.

If the prompt starts with a Pi command, `inline-skill-invocation.ts` leaves it in place. Otherwise, it invokes the first visible mention outside Markdown code through Pi's [`/skill:name` command](https://pi.dev/docs/latest/skills#understand-how-skills-load). Pi expands only one skill per message. The extension tells the model about the other mentions, including those inside collapsed pastes. The model decides whether you asked to use those skills.

The extension wraps Pi's editor. Another extension that replaces it can affect highlighting and completion.

## Quote selection

In fullscreen Pi, select text with the mouse and press Alt+Shift+Q. `quote-selection.ts` appends a Markdown quote to the end of your draft, keeps existing pastes collapsed, and places the cursor below the quote. If Pi cannot supply a selection, you get a warning and the draft stays as it was.

## Session footer

`session-id-footer.ts` inserts the session ID below the working directory and shortens it to fit narrow terminals. It keeps Pi's statistics and extension statuses. Another extension that replaces the footer can override it.

## DeepSeek reasoning

`strip-reasoning-filler.ts` works around repetition loops when Pi replays earlier reasoning. It applies only when the model ID contains `deepseek` and the provider sends text in `reasoning_details`. It removes interjections and keeps the first copy of standalone filler that appears at least three times across the request. It preserves fenced code and edits only the outgoing copy. The recorded transcript stays intact.

## Bash timeout

`bash-timeout.ts` gives a `bash` tool call 1800 seconds if it omits `timeout`. An explicit timeout stands, shorter or longer. The default covers Pi's own tool, the replacement in `sandbox.ts`, and calls from codemode scripts. It leaves `!` and `!!` commands alone.

Without a timeout, a command waiting for input can hold the turn indefinitely because the tool has no terminal. Pi reports a timeout as an error and leaves any retry to the model. The extension states the default in the system prompt's `bash` guidelines and in the error when the default expires. A custom prompt or codemode's `only` mode can omit the guidelines. A codemode script receives the error and decides how much of it to pass on.

## Agent Guard

`agent-guard.ts` checks `bash`, `read`, `write`, `edit`, `grep`, `find`, and `ls` tool calls before they run. It checks `find` as a search of its root and `ls` as a read of its directory. Only a successful check lets the call proceed.

When Agent Guard exits with status 2 and writes a reason to stderr, Pi shows that reason. Other failures, including a missing [executable](setup.md#install) or a five-second timeout, produce the [`guard_unavailable` marker](https://github.com/Entwining/agent-guard/blob/main/docs/setup.md#reason-markers).

## OS sandbox

By default, `sandbox.ts` starts a [Seatbelt sandbox](https://github.com/anthropics/sandbox-runtime) in every Pi mode. The [sandbox policy](setup.md#sandbox-policy) covers commands and file writes.

| Call                                                          | What happens                                                                                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Model's `bash` tool                                           | Runs in the sandbox unless the policy [excludes the command](#excluded-commands) or Pi approves an [escalation](#run-one-command-outside-the-sandbox). |
| Your `!` and `!!` commands and an RPC client's `bash` command | Run in the sandbox unless excluded. These calls skip `tool_call` handlers, including Agent Guard, and cannot request escalation.                       |
| `write` and `edit`                                            | Pi checks the target against the [write policy](#writable-and-protected-paths) before writing from its own process.                                    |
| `powershell`                                                  | Blocked because it uses a separate executor.                                                                                                           |

Pi and its extensions run outside Seatbelt. The sandbox leaves Pi's own read tools unrestricted. A trusted project can change which extensions load or supply its own `bash` tool. Only rely on the sandbox in projects whose settings and extensions you trust.

### Startup failure

If the policy is missing or invalid, the platform is unsupported, or the sandbox fails its self-test, Pi reports the cause.

- `pi -p` and `pi --mode json` write the error to stderr and exit with status 1 before the first model turn. Check the exit status even if the JSON stream contains a session header.
- Interactive and RPC sessions stay open. Pi blocks shell commands, `write`, and `edit`, even when a command matches an exclusion. You can still approve a single `bash` tool call in a [confirmation dialog](#run-one-command-outside-the-sandbox).

macOS cannot nest Seatbelt sandboxes. If another agent runs Pi inside one, launch Pi from a separate terminal pane or an approved command outside that sandbox. To rely on the outer sandbox alone, run `pi --no-sandbox -p "prompt"` inside it.

With the extension loaded, only the startup flag `--no-sandbox` switches off Seatbelt, the file write checks, and auto review for the session. Agent Guard still applies if enabled. Put the flag before another option because Pi can consume a following prompt as its value. Even `--no-sandbox=false` turns the sandbox off. Omit the flag to keep it on.

### Writable and protected paths

Sandboxed commands run in the shell Pi selects, with its startup files. The outer wrapper uses `/bin/sh` and `/usr/bin/env` so it reads no shell startup files and never looks up `env` on `PATH` before Seatbelt applies. Commands get `NODE_USE_ENV_PROXY=1` so Node's `fetch` can use the sandbox proxy.

Pi rejects [policies](setup.md#sandbox-policy) that set `default` or `filesystem.default` to `"allow"`. Sandbox Runtime can otherwise allow writes outside the listed paths and omit its built-in protections for Git and shell files.

In addition to `filesystem.allowWrite`, the following paths are writable unless a deny applies.

- The session's working directory, after following symbolic links.
- A private `TMPDIR` under `/tmp`, short enough for Unix socket paths. Commands can bind and connect to sockets there.
- In a linked Git worktree, the repository's shared Git directory, so Git can update the index and refs. The repository's worktree record must point back to this checkout.
- Sandbox Runtime's defaults include `/tmp/claude`, `~/.npm/_logs`, and `~/.claude/debug`. A `filesystem.denyRead` rule covering either path under `~` removes it from the defaults unless `filesystem.allowRead` reopens it.

Pi checks `write` and `edit` against the same allow and deny lists after following symbolic links. The check includes missing parents that `write` would create. Seatbelt also prevents creating ancestors of a protected path. Where the check cannot reproduce Seatbelt exactly, it denies the write.

#### Programs and settings

The extension protects Pi's agent directory and the project's `.pi`, including the targets of symbolic links directly inside them. It also protects the policy file, this package, the Agent Guard executable, and every directory on Pi's `PATH`. It denies writes at both the original and resolved paths. Sandbox Runtime also protects shell startup files and editor settings under the working directory.

- An empty `PATH` entry makes the working directory read-only. Relative entries resolve against both Pi's and the session's working directories. Global installs such as `cargo install` can fail when they target these directories.
- Keep the files behind these programs, intermediate symbolic links, and other extensions out of writable directories. A global npm package or local extension can remain writable even when its launcher or link is protected.
- Git hooks stay protected in both the working tree's Git directory and a linked worktree's shared Git directory. `filesystem.allowGitConfig` lifts the default restriction on Git config there. Other state Git can act on later, such as a rebase todo, submodule Git directories, and included config files, has no such protection.

#### Project directories

For each directory listed in `filesystem.allowWrite` or added by the extension or Sandbox Runtime, the sandbox protects `<dir>/.pi` and `<dir>/*/.pi`. If a listed path falls inside a project's `.pi`, the whole `.pi` stays protected. Deeper directories such as `node_modules/pkg/.pi` stay writable so commands can install and remove dependencies.

Seatbelt checks only the source and destination of a rename. A command can move a parent containing a deeper `.pi` into a protected position. Only the top-level `.pi` of a directory that already exists at startup and is named without glob characters resists that move. Another project's `.pi` can also link to a writable directory.

Before trusting a checkout under a writable directory or a package inside a monorepo, check the `.pi` that Pi will load there. An earlier command may have put it there. With `defaultProjectTrust` set to `always`, Pi can load it without asking.

### Excluded commands

With the sandbox running, an excluded command runs outside it with your full permissions. Pi skips the dialog and auto review even if the model requests escalation. For example, a policy could include `"excludedCommands": ["demo preview"]` for a program that launches a browser.

The match covers the whole call after Pi's configured `shellCommandPrefix`. The prefix still runs with the command in the shell Pi selected at startup. After quote removal, the first words must match the entry exactly. Every word, including additional arguments, must follow these rules.

- Separate words with spaces. Plain text can contain ASCII letters, digits, and `-_./:=,@%+`. A word cannot start with an unquoted `=`.
- Single- or double-quoted parts can also contain spaces and `~`. You can mix plain and quoted parts in one word, as in `--title="Page one"`.
- A pipe, redirect, second command, comment, newline, variable, glob, backslash, or unquoted `~` prevents a match. The same rules apply to policy entries. An invalid entry or a value such as `null` for the list invalidates the policy.

For this example, `demo preview --title="Page one"` matches. Neither `demo --verbose preview` nor `MODE=1 demo preview` starts with the required words. In `demo preview | tail`, the whole pipeline stays sandboxed by default. A model can still request approval for the whole pipeline.

When the running sandbox has exclusions, Pi's default `bash` guidelines explain the rule before the first call. Pi lists whole entries that fit within 256 characters. This limit affects only the prompt. A custom prompt or codemode's `only` mode can omit the guidelines.

If the sandboxed `bash` tool returns a result and the command starts with an entry's words, at its beginning or after `;`, `&`, `|`, or a newline, Pi adds a line explaining why the exclusion did not apply. A mention elsewhere, such as in an argument, a comment, or a path, adds no line.

### Run one command outside the sandbox

The model can request full permissions for one `bash` call with `unsandboxed: true` and a nonblank `justification`. It should request this after a necessary command is blocked, or on the first attempt for a known block such as launching Chromium on macOS. Check for partial changes before retrying.

Every model `bash` call, even an [excluded command](#excluded-commands), must first pass all `tool_call` handlers. Agent Guard sees the command the model supplied. The sandbox extension then adds any `shellCommandPrefix` for execution and approval. The escalation request has no effect with `--no-sandbox`.

While the sandbox runs, [auto review](#auto-review) decides whether to ask you. When the sandbox is unavailable, only your dialog approval can let the command run, even if the sandbox failed to restart during review.

The dialog shows the command including its prefix, the working directory, the model's justification, and the reviewer's reason or a notice that the sandbox is unavailable. Newlines stay visible. If any field contains other control or formatting characters, Pi escapes them and doubles backslashes in every field. RPC clients receive a `confirm` request. Only a boolean `true` approves the command, for this call alone.

### Auto review

Auto review sees only `bash` calls the model asks to run outside the sandbox. A sandbox denial alone does not trigger review. If the sandbox allows access to a Git host, a push or merge can succeed without a review, a dialog, or an entry in the [decision log](#decision-log).

Pi asks the session's current model in a separate request, using the session's provider and thinking level. The request bypasses other extensions' `before_provider_headers` and `before_provider_request` handlers, including any routing they perform.

The [review policy](../lib/sandbox-review-policy.ts) asks the model to allow recoverable steps toward your task and flag leaks or actions outside your instructions. A task can authorize creating and pushing its branches and opening pull or merge requests. Landing a change on the default branch, by push or merge, needs your explicit authorization for that change or batch, as do irreversible effects and changes to protections for later commands.

| Result                                               | What Pi does                                                                                                                                                                                                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `allow`                                              | Runs the command silently, including in print and JSON modes.                                                                                                                                                                                         |
| `review`                                             | Asks you in a dialog. In print and JSON modes there is no dialog. If the dialog is unavailable, fails, or goes unanswered for 60 seconds, Pi refuses the call and tells the agent to ask in the conversation. A reply you type can authorize a retry. |
| Failure, unusable reply, or 60-second review timeout | Refuses the command without a dialog and tells the agent why. A late verdict cannot approve it.                                                                                                                                                       |

Only a reviewer's `allow` can be reused. It covers the identical command, including the prefix, in the same working directory and running session. Editing files or changing the justification does not end reuse, so the same command can run changed code.

New typed input ends reuse immediately, even while queued. A change to the branch's delivered inputs or declines, including delivery of queued input or a rewind, also ends reuse. A change during review blocks the call even if the verdict is `allow`. Ending the session cancels pending requests.

#### What the reviewer sees

Pi sends the working directory, the entire command, the justification, and the current branch's history of typed messages and declined commands in order. Only the typed messages can grant permission.

- The extension records interactive input as session entries starting when the sandbox starts. It stops recording if startup fails. When you resume a session from a version with an optional judge, only messages typed while that judge was enabled have entries.
- The transcript confirms delivery. A user message matches the newest waiting input with the same text. If none matches, Pi counts the input only if exactly one is waiting, as when a skill rewrites it. The input counts where it was typed, so a queued message typed before a refusal cannot lift it. Undelivered input, such as text handled by an extension or returned to the editor by a fork or rewind, does not count.
- Input from RPC or an extension does not itself create a typed entry. CLI prompts, piped text, and file text added to the first prompt count as typed, even when another agent supplies them or pastes into the terminal. An SDK prompt counts unless the host specifies another source.
- Earlier input handlers can change the text that gets recorded. This package loads `sandbox.ts` before `inline-skill-invocation.ts`.
- After a `review` verdict, Pi records a negative answer as a decline. Dismissing the confirmation can return the same answer. A timeout, missing or failed dialog, or aborted request records no decline.

The reviewer gets the latest 20 declines, the first message, and the newest messages that fit the remaining budget. The messages share 64,000 characters of JSON text, up to 16,000 each. Long messages, declined commands, and justifications lose their middle. If the command including its prefix exceeds 32,000 characters, Pi refuses the escalation without sending it to the model.

#### Decision log

Pi logs each approval request in `extensions/sandbox-review.jsonl` in the [agent directory](setup.md#sandbox-policy), protected from sandboxed writes. A log write failure goes to stderr without changing the decision. Calls refused for lack of justification or aborted before approval begins produce no entry. Join `sessionId` and `toolCallId` to the transcript for the command and justification. A codemode script's `bash` call appears in its tool result's `nestedCalls.calls` rather than among the assistant's tool calls. Pi records no arguments for a nested call over 8 KiB or once a script's calls exceed 32 KiB, and no calls after the first 256.

- `timestamp` marks the request start. `decision` records permission (`accept`, `reject`, or `cancelled`). Check the tool result for the command's exit status. `source` identifies who decided or what prevented approval.
- A fresh review records `reviewDurationMs`, `policy` (the preallow revision the policy was adapted from), `policySha256` (the digest of the instructions sent), `thinkingLevel`, any `shellCommandPrefix`, and the `provider` and `modelId` if a model is selected. A verdict adds `verdict` and `reason`. A failed review adds `error`. A reused allow points to the original tool call with `reusedFrom` and makes no model request.
- Count dialog attempts by the presence of `dialogDurationMs`. Use only entries with `source: "user"` to measure response times.

### RPC and SDK sessions

Wait for each RPC session switch to return before sending another. Pi normally shuts down one session before starting its replacement. Overlapping switches can leave later sessions' commands blocked.

Sandbox Runtime holds one policy per process. Even when an SDK host passes a different `agentDir` to `createAgentSession`, the extension reads and protects the process-wide agent directory. Run concurrent sandboxed sessions in separate processes.

- While one session holds the sandbox, a second cannot start its own, even with the same resource loader or session file. Its calls follow the [startup failure rules](#startup-failure). Sessions sharing a session manager count as one.
- Shutdown or disposal releases the sandbox, even during startup. Disposing during startup without a shutdown can block a start on another loader until cleanup finishes. If the host changes the session ID with `newSession()`, disposal alone can leave the sandbox held.
- Sessions sharing a resource loader use the last shell settings read on that loader. The extension reads `--no-sandbox` at each start and remembers the result per session manager. Pi can send auto review entries to the session that started last on that loader.
