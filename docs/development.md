# Development

## Run the checks

Use the Bun version in [`package.json`](../package.json), with Node.js 26.13.0 or newer and Git on your `PATH`. The release test runs semantic-release under Node.js.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run check
```

`check` runs formatting checks, lint, strict TypeScript, and tests. The [loading test](../tests/fixtures/resource-loader.ts) exercises Pi's package filters, extension order, and native footer in isolation. The [release test](../tests/fixtures/release.mjs) runs semantic-release against a local Git remote in dry-run mode. Neither needs a live model or release credentials.

CI also checks whether npm can resolve the package's dependencies. If that step fails after an update, reproduce the [npm dry run](../.github/workflows/check.yml) with only `package.json` in a temporary directory. npm resolves even the development dependencies it omits from disk.

## Try a local checkout

Disable the installed copy in `pi config` first to avoid registering the same extensions twice. From the checkout, run `pi -e .` to try the package or `pi -e ./extensions/session-id-footer.ts` to try one extension on its own.

For a [real sandbox check](../AGENTS.md#sandbox), start Pi in a disposable project with `pi -e /path/to/checkout` and a [sandbox policy](setup.md#sandbox-policy). The sandbox protects the package directory, so a write in the checkout can fail even when a write in an ordinary project would succeed. For a write check, compare creating `notes.txt` with creating `.pi/notes.txt` through `bash` and through `write`.

## Release

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/). After checks pass on `main`, [semantic-release](../.releaserc.json) publishes the next `0.0.x` Git tag and GitHub release notes for a `fix`, `perf`, `feat`, or breaking change. Ordinary `docs` and `chore` commits do not trigger a release. A breaking change such as `docs!: change the configuration contract` still does.

If a release stops, check whether the tag reached GitHub. Before the tag is pushed, you can retry by running the [Check workflow](../.github/workflows/check.yml) manually on `main`. Once the tag is there, semantic-release uses it as the starting point for the next release. Check the corresponding GitHub release separately if publication failed after the push.
