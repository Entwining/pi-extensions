import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { cleanup, outside } from '../tests/fixtures/sandbox-extension';
import {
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
