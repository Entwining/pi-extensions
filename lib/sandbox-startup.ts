import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { spawnSync } from 'node:child_process';
import { writeSync } from 'node:fs';

const denied = 'sandbox_apply: Operation not permitted';
const nestedReason =
  'Pi runs inside another OS sandbox, and macOS cannot nest Seatbelt sandboxes. Launch Pi outside that sandbox, such as from a separate terminal pane, or use --no-sandbox to rely on the outer sandbox alone.';

// An outer sandbox can deny /tmp before the self-test reaches sandbox-exec.
// Confirm nesting with Seatbelt rather than guessing from a filesystem error.
async function nestedSandbox() {
  const { wrapCommandWithSandboxMacOS } =
    await import('@anthropic-ai/sandbox-runtime/dist/sandbox/macos-sandbox-utils.js');
  const wrapped = wrapCommandWithSandboxMacOS({
    command: 'true',
    binShell: '/bin/sh',
    needsNetworkRestriction: true,
    readConfig: undefined,
    writeConfig: undefined,
  });
  const probe = spawnSync('/bin/sh', ['-c', `/usr/bin/${wrapped}`], {
    encoding: 'utf8',
    timeout: 2_000,
  });
  return probe.stderr?.includes(denied);
}

export async function startupFailure(mode: ExtensionContext['mode'], error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  const nested =
    reason.includes(denied) ||
    (error instanceof Error &&
      'syscall' in error &&
      error.syscall === 'mkdtemp' &&
      (await nestedSandbox().catch(() => false)));
  // Pi catches session_start errors and ignores ctx.shutdown() in print and
  // JSON modes. SDK hosts also default to print, so check Pi's CLI markers.
  if (
    (mode === 'print' || mode === 'json') &&
    process.title === 'pi' &&
    process.env.PI_CODING_AGENT === 'true'
  ) {
    const message = nested
      ? nestedReason
      : `${reason} Fix the error and restart Pi, or use --no-sandbox to run without the sandbox.`;
    try {
      writeSync(2, `Pi could not start the OS sandbox: ${message}\n`);
    } finally {
      process.exit(1);
    }
  }
  return nested ? nestedReason : reason;
}
