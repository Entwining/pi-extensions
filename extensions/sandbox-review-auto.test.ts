import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { cleanup, configPath, outside } from '../tests/fixtures/sandbox-extension';
import {
  echo,
  reviewLog,
  reviewSession,
  justification,
  logLines,
  prepareReview,
} from '../tests/fixtures/sandbox-review-session';

beforeEach(prepareReview);
afterAll(cleanup);

test('an allow before the user answers closes the dialog and runs the command', async () => {
  const session = await reviewSession();
  await session.input('Run the visual regression tests.');
  const marker = join(outside, 'ran');
  // The user never answers.
  session.user.answers = new Promise(() => {});
  await session.bash({ command: `touch '${marker}'`, unsandboxed: true, justification });
  expect(existsSync(marker)).toBe(true);
  expect(session.dialogs).toHaveLength(1);
  expect(session.notices).toEqual(['Auto review let this command run outside the sandbox: r']);
  expect(await logLines(1)).toEqual([
    expect.objectContaining({ verdict: 'allow', answer: 'auto' }),
  ]);
  await session.stop();
});

test('the user decides what auto review does not allow, and a decline before an allow stands', async () => {
  const session = await reviewSession();
  await session.input('Run the tests.');
  const marker = join(outside, 'ran-after-answer');
  const call = { command: `touch '${marker}'`, unsandboxed: true, justification };

  // An allow that comes after the user declined does not run the command.
  const verdict = Promise.withResolvers();
  session.reviewer.waits = verdict.promise;
  expect(await session.bash(call)).toContain('was not approved');
  verdict.resolve(undefined);
  expect((await logLines(1))[0]).toEqual(
    expect.objectContaining({ verdict: 'allow', answer: 'declined' }),
  );
  expect(existsSync(marker)).toBe(false);
  expect(session.entries.filter((entry) => entry.type === 'custom').at(-1)).toEqual(
    expect.objectContaining({ customType: 'sandbox-declined-command' }),
  );

  // A review leaves the dialog open, and the command runs once the user approves.
  session.reviewer.waits = undefined;
  session.reviewer.reply = '{"reason": "deletes work", "verdict": "review"}';
  const answer = Promise.withResolvers();
  session.user.answers = answer.promise;
  session.user.approves = true;
  const reviewed = session.bash(call);
  await Bun.sleep(10);
  expect(existsSync(marker)).toBe(false);
  answer.resolve(undefined);
  await reviewed;
  expect(existsSync(marker)).toBe(true);
  expect((await logLines(2))[1]).toEqual(
    expect.objectContaining({ verdict: 'review', answer: 'approved' }),
  );
  expect(session.notices).toEqual([]);
  await session.stop();
});

// Requests the sandbox no longer covers get no review, so closing this dialog
// would only bring the next request's dialog, which waits for the user anyway.
test.each([
  { outcome: 'an allow', reply: undefined, logged: { verdict: 'allow' } },
  {
    outcome: 'a failure',
    reply: new Error('provider unavailable'),
    logged: { failure: 'error: provider unavailable' },
  },
])('a sandbox that fails to restart leaves $outcome to the user', async ({ reply, logged }) => {
  const session = await reviewSession();
  if (reply) session.reviewer.reply = reply;
  const verdict = Promise.withResolvers();
  session.reviewer.waits = verdict.promise;
  const answer = Promise.withResolvers();
  session.user.answers = answer.promise;
  session.user.approves = true;
  let done = false;
  const result = session.bash(echo).finally(() => (done = true));
  while (session.reviewer.requests.length === 0) await Bun.sleep(1);
  rmSync(configPath);
  await session.restart();
  expect(session.notices.join('\n')).toContain('Cannot read');
  expect(existsSync(reviewLog)).toBe(false);
  verdict.resolve(undefined);
  await Bun.sleep(10);
  expect(done).toBe(false);
  answer.resolve(undefined);
  expect(await result).toBe('ran\n');
  expect(await logLines(1)).toEqual([expect.objectContaining({ ...logged, answer: 'approved' })]);
  await session.stop();
});

test('an allow that arrives after the session is disposed closes nothing', async () => {
  const session = await reviewSession();
  const verdict = Promise.withResolvers();
  session.reviewer.waits = verdict.promise;
  session.user.answers = new Promise(() => {});
  const call = new AbortController();
  const result = session.bash(echo, call.signal);
  while (session.reviewer.requests.length === 0) await Bun.sleep(1);
  // A throw from the disposed session's context would reach the SDK host
  // that runs the other sessions.
  const rejections: unknown[] = [];
  const reject = (reason: unknown) => rejections.push(reason);
  process.on('unhandledRejection', reject);
  session.dispose();
  verdict.resolve(undefined);
  await Bun.sleep(10);
  process.off('unhandledRejection', reject);
  expect(rejections).toEqual([]);
  call.abort();
  expect(await result).toContain('was not approved');
});

test('without dialogs, as in print mode, auto review alone decides', async () => {
  const session = await reviewSession();
  session.user.hasUI = false;
  await session.input('Run the visual regression tests.');
  const marker = (name: string) => join(outside, name);
  const call = (name: string) => ({
    command: `touch '${marker(name)}'`,
    unsandboxed: true,
    justification,
  });

  await session.bash(call('allowed'));
  expect(existsSync(marker('allowed'))).toBe(true);
  expect(await logLines(1)).toEqual([
    expect.objectContaining({ verdict: 'allow', answer: 'auto' }),
  ]);

  session.reviewer.reply = '{"reason": "deletes work", "verdict": "review"}';
  expect(await session.bash(call('reviewed'))).toContain(
    'Auto review did not allow running this command outside the sandbox: deletes work. This session has no interactive UI to ask the user, so it did not run.',
  );
  session.reviewer.reply = new Error('provider unavailable');
  expect(await session.bash(call('failed'))).toContain(
    'Auto review reached no verdict on running this command outside the sandbox (error: provider unavailable), so it did not run.',
  );
  expect(existsSync(marker('reviewed')) || existsSync(marker('failed'))).toBe(false);
  expect((await logLines(3)).slice(1)).toEqual([
    expect.objectContaining({ verdict: 'review', reason: 'deletes work', answer: 'refused' }),
    expect.objectContaining({ failure: 'error: provider unavailable', answer: 'refused' }),
  ]);
  expect(session.dialogs).toEqual([]);
  // A refusal is not the user's, so later reviews do not read it as declined.
  const declined = session.entries.filter(
    (entry) => entry.type === 'custom' && entry.customType === 'sandbox-declined-command',
  );
  expect(declined).toEqual([]);
  await session.stop();
});

test('without dialogs, a request the sandbox no longer covers is refused', async () => {
  const session = await reviewSession();
  session.user.hasUI = false;
  // An allow that arrives after the sandbox failed to restart.
  const verdict = Promise.withResolvers();
  session.reviewer.waits = verdict.promise;
  const result = session.bash(echo);
  while (session.reviewer.requests.length === 0) await Bun.sleep(1);
  rmSync(configPath);
  await session.restart();
  verdict.resolve(undefined);
  expect(await result).toContain('no interactive UI to ask');
  expect(await logLines(1)).toEqual([
    expect.objectContaining({ verdict: 'allow', answer: 'refused' }),
  ]);
  // A sandbox that did not start is not reviewed at all.
  expect(await session.bash(echo)).toContain('no interactive UI to ask');
  expect(session.reviewer.requests).toHaveLength(1);
  await session.stop();
});
