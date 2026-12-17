import * as mac from '@anthropic-ai/sandbox-runtime/dist/sandbox/macos-sandbox-utils.js';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, spyOn, test } from 'bun:test';
import { startupFailure } from '../lib/sandbox-startup';

test('distinguishes nested Seatbelt from an ordinary mkdtemp failure in an SDK host', async () => {
  const error = Object.assign(new Error('EPERM: mkdtemp'), { syscall: 'mkdtemp' });
  const wrap = spyOn(mac, 'wrapCommandWithSandboxMacOS');
  try {
    wrap.mockReturnValueOnce(
      "env /bin/sh -c 'echo sandbox_apply: Operation not permitted >&2; exit 71'",
    );
    expect(await startupFailure('print', error)).toContain('cannot nest Seatbelt sandboxes');
    wrap.mockReturnValueOnce('env /usr/bin/true');
    expect(await startupFailure('print', error)).toBe(error.message);
  } finally {
    wrap.mockRestore();
  }
});

test.each(['print', 'json'])(
  'Pi exits before reading the prompt in %s mode when the sandbox cannot start',
  (mode) => {
    const root = mkdtempSync(join(tmpdir(), 'pi-startup-'));
    try {
      for (const dir of ['project', 'home', 'agent', 'tmp']) mkdirSync(join(root, dir));
      const sentinel = join(root, 'sentinel.ts');
      writeFileSync(sentinel, "export default pi => { pi.on('input', () => process.exit(42)) }");
      const args = mode === 'print' ? ['-p'] : ['--mode', 'json'];
      const sandbox = join(import.meta.dir, 'sandbox.ts');
      const result = spawnSync(
        join(import.meta.dir, '../node_modules/.bin/pi'),
        ['--offline', '--no-session', '-ne', '-e', sandbox, '-e', sentinel, ...args, 'test'],
        {
          cwd: join(root, 'project'),
          env: {
            PATH: process.env.PATH,
            HOME: join(root, 'home'),
            TMPDIR: join(root, 'tmp'),
            PI_CODING_AGENT_DIR: join(root, 'agent'),
          },
          encoding: 'utf8',
          timeout: 15_000,
          killSignal: 'SIGKILL',
        },
      );
      if (result.error) throw result.error;
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(
        /Pi could not start the OS sandbox: (Cannot read|The sandbox supports only macOS).*--no-sandbox/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  20_000,
);
