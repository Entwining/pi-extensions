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

test('explains exclusions only for the running sandbox before the first bash call', async () => {
  exclude('demo preview', 'lookup "two words"');
  const flags = { 'no-sandbox': false };
  const session = start(flags);
  const guidelines = async (current = session) => {
    const bash = ['Existing rule.'];
    await current.beforeAgentStart({ bash });
    return bash;
  };
  await session.started;
  const rules = await guidelines();
  expect(rules).toEqual([
    'Existing rule.',
    expect.stringContaining('`demo preview`, `lookup "two words"`'),
  ]);
  expect(rules[1]).toMatch(/whole bash call with plain arguments.*pipeline.*exit status 0/);
  expect(rules[1]).toContain('even quoted, such as `|`, `\\`, `*`');
  const other = session.another();
  await other.started;
  expect(await guidelines(other)).toEqual(['Existing rule.']);
  await other.stop();

  exclude();
  await session.restart();
  expect(await guidelines()).toEqual(['Existing rule.']);
  exclude('lookup');
  flags['no-sandbox'] = true;
  await session.restart();
  expect(await guidelines()).toEqual(['Existing rule.']);
  await session.stop();
});

test('bounds the exclusion list without cutting a command short', async () => {
  const commands = Array.from({ length: 100 }, (_, i) => `demo task-${i}`);
  exclude('demo preview', 'long'.repeat(500), 'lookup', ...commands);
  const session = start();
  await session.started;
  const rules: Record<string, string[]> = {};
  await session.beforeAgentStart(rules);
  const rule = rules.bash?.[0];
  expect(rule).toContain('`demo preview`, `lookup`');
  expect(rule).not.toContain('long');
  expect(rule?.length).toBeLessThan(800);
  await session.stop();
});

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
