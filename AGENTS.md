# Maintaining Pi extensions

This package adapts Pi to tools that own the decisions: [Agent Guard](https://github.com/Entwining/agent-guard) owns the guard rules and [Sandbox Runtime](https://github.com/anthropics/sandbox-runtime) owns the OS profile. Do not reimplement either here.

Run `bun run check` before handing off a change. [`docs/usage.md`](docs/usage.md) is the behavior contract users read; change it together with the behavior it describes.

## Extensions and tests

Keep each extension usable on its own. Add its entry point to [`pi.extensions`](package.json) and its expected hooks to the [loading test](tests/fixtures/resource-loader.ts).

Import Pi APIs only through public package roots. Declare host-provided packages as `"*"` peers and pin the versions CI exercises in `devDependencies`.

Derive narrower views from exported SDK types. Keep partial SDK adapters at the call site. Explain each production cast locally and verify its runtime contract in code or a test. Use non-null assertions only when the source guarantees a value.

Use only synthetic inputs in tests, including credentials, transcripts and settings, and keep test writes under the fixture root. In [loading tests](tests/resource-loader.test.ts), isolate `HOME`, `PI_CODING_AGENT_DIR` and the project before importing Pi, because resource discovery also reads `~/.agents/skills`.

## Sandbox

Pi runs `write` and `edit` outside Seatbelt, so their static check must reject every write the profile denies.

Apply `excludedCommands` only while the sandbox runs and only when the [whole call](docs/usage.md#excluded-commands) matches an entry with plain arguments. When the sandbox cannot enforce its policy, block every call it covers except a `bash` call the user approves. When it fails to start, Pi's CLI exits nonzero before the first model turn in print and JSON modes.

CI mocks the sandbox. After a change to the wrapper or any Sandbox Runtime update, check an allowed and a blocked operation on the affected path under the real sandbox on macOS.

## Auto review

Auto review exists so that the user is asked only about effects that need their own authorization, while ordinary task steps run without them.

While the sandbox runs, review escalations even without a UI. Run silently only on `allow`. Refuse on reviewer failure or timeout. A `review` verdict requires a user decision; if no dialog is available or the user does not answer in time, refuse and tell the agent to ask in the conversation. Reuse only reviewer allows, within the scope [`docs/usage.md`](docs/usage.md#auto-review) states.

Take the user's authorization only from typed input recorded as session entries; the transcript only confirms delivery. `sandbox.ts` records that input as Pi hands it on, so load it before any extension that rewrites input.

Auto review sees only escalations: a command the sandbox allows, such as a push or merge over an allowed network host, runs without it, so do not rely on it to enforce rules for such actions. Its [policy](lib/sandbox-review-policy.ts) is adapted from preallow's, which reviews only what Claude Code's auto-mode classifier did not allow, so judge it by verdicts, not wording. Before changing it, compare the old and proposed verdicts on the same real escalation requests kept outside this repository with what Claude Code's classifier and preallow together would decide, and count wrong `allow` verdicts and needless `review` verdicts separately.

## Dependencies and releases

Give packages that must move together, or whose updates may need code changes or a separate revert, their own [Renovate group](.github/renovate.json) across update types. Disable automerge for major updates that no pull-request check exercises.

The workflow also resolves the package with npm, separately from Bun's lockfile. Keep its `--min-release-age-exclude` pattern equal to the exemption in Pi's configured `npmCommand`, and keep Renovate's minimum release age at least as long as `--min-release-age` for every package outside that pattern.

Run the [Check workflow](.github/workflows/check.yml) on both `pull_request` and `merge_group`. Keep release credentials in the release step and publish in the same workflow, because a tag pushed with `GITHUB_TOKEN` does not start another workflow. Take versions only from Git tags, and stay on `0.0.x` until the maintainer explicitly chooses `1.0.0`.
