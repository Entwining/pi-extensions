# Repository instructions

This repository distributes one Pi Git package. Each production file in `extensions/` is independently selectable; [`package.json`](package.json) lists its entry points explicitly so tests and fixtures are never loaded as extensions.

## Runtime boundaries

- Import Pi APIs only through public package roots. Pi supplies its host packages at runtime, so keep them as `"*"` peers and pin the versions exercised by CI in `devDependencies`.
- [`agent-guard.ts`](extensions/agent-guard.ts) translates events and preserves failure-as-block behavior. Guard rules and the executable belong to [Agent Guard](https://github.com/Entwining/agent-guard); do not reproduce those rules here.
- [`sandbox.ts`](extensions/sandbox.ts) adapts Pi's shell seams to [Sandbox Runtime](https://github.com/anthropics/sandbox-runtime), which owns the OS profile; do not hand-write Seatbelt or bubblewrap rules here. Every path that cannot apply the policy blocks the call, except a `bash` call that the user approves in Pi's UI, or that auto review allows while the sandbox runs, to run outside the sandbox, and the static `write`/`edit` check may be stricter than the profile but never looser. A command that the policy's `excludedCommands` names leaves the sandbox only when it is the whole call with plain arguments; the matcher in [`sandbox-exclusion.ts`](lib/sandbox-exclusion.ts) accepts only words that bash and zsh do not expand, so widen it only with characters that neither shell treats specially. CI runs no real sandbox, so a change to the wrapper or a Sandbox Runtime update needs a check against the real sandbox on macOS.
- Auto review runs a command without the user only on an allow that arrives before the user's answer; any other verdict, failure, or timeout leaves the dialog to the user. Its user messages come only from typed input recorded as session entries, never from the transcript. Its policy in [`sandbox-review-policy.ts`](lib/sandbox-review-policy.ts) is adapted from preallow's: check a change to it against real escalation requests kept outside this repository.
- The footer reuses Pi's `FooterComponent` through a partial session adapter because the extension context does not expose an `AgentSession`. Changes to that adapter need a real component render check; a type assertion does not verify its runtime contract.
- The reasoning workaround is limited to DeepSeek models and their provider payload. Preserve the stored transcript and code when changing replayed reasoning.

## Validation and delivery

Run `bun run check` before delivery. Keep tests beside their extension when they exercise its behavior; package discovery and cross-extension checks belong in `tests/`.

Use synthetic inputs. Loading tests must isolate the process home, agent directory, and project before importing Pi, because resource discovery also searches the home directory. Do not use live model credentials, transcripts, or user configuration in tests.

TypeScript checks production code and TypeScript tests. Derive narrower views from SDK-exported types with utilities such as `Pick` and `Parameters` instead of restating their method signatures. Keep partial test doubles and the footer's session adapter at their test or API boundary instead of adding replacement SDK declarations. A production assertion needs a local explanation of the SDK mismatch and a check of the runtime contract; a generic helper must not hide it. A non-null assertion needs a source invariant, such as a required regex capture, rather than an assumed external value.

The [Check workflow](.github/workflows/check.yml) checks pull requests and releases successful main-branch changes with semantic-release. Keep release credentials confined to the release step, and keep publishing in the same workflow: tags created with `GITHUB_TOKEN` do not trigger another workflow. Versions come from Git tags, not a second version file or a generated commit. Releases stay on `0.0.x`, including features and breaking changes, until the maintainer explicitly chooses `1.0.0`.

The [Renovate configuration](.github/renovate.json) maintains the lockfile and puts updates in one routine group that merges once pull-request checks pass. Give a dependency its own group, across update types, when it must move with other packages or its updates can need code changes or a separate revert. A dependency whose major updates no pull-request check exercises needs a rule that requires review. Keep Renovate's npm release age at least as long as the workflow's `--min-release-age` for every package outside its `--min-release-age-exclude` pattern, and keep that pattern equal to the exemption in Pi's `npmCommand`.
