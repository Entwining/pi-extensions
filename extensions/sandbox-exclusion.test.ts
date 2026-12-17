import { writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeEach, expect, test } from 'bun:test';
import {
  cleanup,
  config,
  configPath,
  manager,
  outside,
  prepare,
  privateTmp,
  run,
  start,
} from '../tests/fixtures/sandbox-extension';

beforeEach(prepare);
afterAll(cleanup);

// Prints where it ran: the sandbox's private TMPDIR, or the one Pi has.
const report = join(outside, 'report');
const writeReport = () =>
  writeFileSync(report, `#!/bin/sh\nprintf '%s %s\\n' "$PREFIXED" "\${TMPDIR-unset}"\n`, {
    mode: 0o755,
  });
const exclude = (...excludedCommands: unknown[]) =>
  writeFileSync(configPath, JSON.stringify({ ...config, excludedCommands }));

test('runs an excluded command outside the sandbox without asking, and only alone', async () => {
  writeReport();
  exclude(report);
  const session = start({}, { shellCommandPrefix: 'export PREFIXED=1' });
  await session.started;
  const wrapped: string[] = [];
  manager.wrap = (command) => (wrapped.push(command), command);
  const outsideLine = `1 ${process.env.TMPDIR ?? 'unset'}\n`;
  const insideLine = `1 ${privateTmp()}\n`;
  expect(outsideLine).not.toBe(insideLine);

  expect(await session.bash({ command: `${report} --any 'quoted args'` })).toBe(outsideLine);
  // A request to leave the sandbox needs no approval for it.
  expect(
    await session.bash({ command: report, unsandboxed: true, justification: 'A browser.' }),
  ).toBe(outsideLine);
  expect(session.dialogs).toEqual([]);
  expect(wrapped).toEqual([]);

  // Anything more keeps the call sandboxed, says why in one line, and needs
  // approval to leave the sandbox.
  const note = `Ran in the sandbox: \`${report}\` runs outside it only as the whole call, with plain arguments.`;
  expect(await session.bash({ command: `${report} 2>&1 | cat` })).toBe(insideLine + note);
  expect(
    await session.bash({ command: `${report} 2>&1`, unsandboxed: true, justification: 'Denied.' }),
  ).toContain('The user declined');
  expect(session.dialogs).toHaveLength(1);
  expect(await session.bash({ command: 'true' })).not.toContain('Ran in the sandbox');

  // So do the user's ! commands, to which Pi adds the prefix itself.
  expect(await run(session.operations(), `export PREFIXED=1\n${report}`)).toEqual({
    exitCode: 0,
    output: outsideLine,
  });
  expect(await run(session.operations(), `export PREFIXED=1\n${report}; true`)).toEqual({
    exitCode: 0,
    output: insideLine,
  });
  // Another prefix than the one in the settings is part of the command.
  expect(await run(session.operations(), `export PREFIXED=1 OTHER=1\n${report}`)).toEqual({
    exitCode: 0,
    output: insideLine,
  });
  await session.stop();
});

test('runs an excluded command in the shell Pi resolved, from any working directory', async () => {
  writeReport();
  exclude(report);
  const shell = join(outside, 'relative-shell');
  writeFileSync(shell, '#!/bin/sh\nexec /bin/sh "$@"\n', { mode: 0o755 });
  const session = start({}, { shellPath: relative(process.cwd(), shell) });
  await session.started;
  expect(await run(session.operations(), report)).toEqual({
    exitCode: 0,
    output: ` ${process.env.TMPDIR ?? 'unset'}\n`,
  });
  await session.stop();
});

test.each([['date $(id)'], ['date; id'], ['a ~'], [''], [7]])(
  'refuses the policy when excludedCommands holds %j',
  async (entry) => {
    exclude(entry);
    const session = start();
    await session.started;
    expect(await session.bash({ command: 'date' })).toContain(
      'excludedCommands must list commands as strings of plain words',
    );
    await session.stop();
  },
);

test('refuses the policy when excludedCommands is null', async () => {
  writeFileSync(configPath, JSON.stringify({ ...config, excludedCommands: null }));
  const session = start();
  await session.started;
  expect(await session.bash({ command: 'date' })).toContain('excludedCommands must list');
  await session.stop();
});
