import { hash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { cleanup, configPath, outside, start } from '../tests/fixtures/sandbox-extension';
import {
  echo,
  reviewSession,
  logLines,
  prepareReview,
} from '../tests/fixtures/sandbox-review-session';

beforeEach(prepareReview);
afterAll(cleanup);

const allow = '{"reason":"Tests are in scope.","verdict":"allow"}';
const review = '{"reason":"Deletes work.","verdict":"review"}';

test('waits for review before asking and runs an allow silently', async () => {
  const session = start({}, { shellCommandPrefix: 'export PREFIXED=1' });
  await session.started;
  const verdict = Promise.withResolvers<void>();
  session.reviewer.waits = verdict.promise;
  session.reviewer.reply = allow;
  const marker = join(outside, 'ran');
  const result = session.bash({ ...echo, command: `touch '${marker}'` });
  while (!session.reviewer.requests.length) await Bun.sleep(1);
  expect(session.dialogs).toEqual([]);
  expect(existsSync(marker)).toBe(false);
  verdict.resolve();
  await result;
  expect(existsSync(marker)).toBe(true);
  expect(session.dialogs).toEqual([]);
  expect(session.notices).toEqual([]);
  expect(logLines()).toEqual([
    {
      timestamp: expect.any(String),
      sessionId: session.sessionId,
      toolCallId: 'fixture',
      modelId: 'reviewer',
      provider: 'test',
      thinkingLevel: 'high',
      policy: expect.any(String),
      policySha256: hash('sha256', session.reviewer.requests[0]?.context.systemPrompt ?? ''),
      shellCommandPrefix: 'export PREFIXED=1',
      verdict: 'allow',
      reason: 'Tests are in scope.',
      reviewDurationMs: expect.any(Number),
      decision: 'accept',
      source: 'auto_review',
    },
  ]);
  await session.stop();
});

test('reuses only exact auto allows until new typed input, even when a follow-up is queued', async () => {
  const session = await reviewSession();
  await session.input('Test it.');
  session.reviewer.reply = allow;
  await session.bash(echo, undefined, 'original');
  session.reviewer.reply = review;
  await session.input('Status?', 'rpc');
  expect(await session.bash({ ...echo, justification: 'Rerun after editing.' })).toBe('ran\n');
  expect(logLines()[1]).toEqual({
    timestamp: expect.any(String),
    sessionId: session.sessionId,
    toolCallId: 'fixture',
    decision: 'accept',
    source: 'auto_review',
    reusedFrom: 'original',
  });
  session.user.approves = true;
  await session.bash({ ...echo, command: 'echo  ran' });
  expect(session.reviewer.requests).toHaveLength(2);
  session.typed('Stop running tests.');
  await session.bash(echo);
  session.user.approves = false;
  expect(await session.bash(echo)).toContain('Do not retry');
  expect(session.reviewer.requests).toHaveLength(4);
  await session.stop();
});

test('a different directory, a decline and a restart each require a fresh review', async () => {
  const session = await reviewSession();
  session.reviewer.reply = allow;
  await session.bash(echo);
  session.changeDirectory(outside);
  await session.bash(echo);
  session.reviewer.reply = review;
  await session.bash({ ...echo, command: 'echo  ran' });
  session.reviewer.reply = allow;
  await session.bash(echo);
  await session.restart();
  await session.bash(echo);
  expect(session.reviewer.requests).toHaveLength(5);
  await session.stop();
});

test('a delivered follow-up and a rewind both invalidate an earlier allow', async () => {
  const session = await reviewSession();
  session.reviewer.reply = allow;
  session.typed('Do not run this again.');
  await session.bash(echo);
  session.deliver('Do not run this again.');
  await session.bash(echo);
  session.entries.pop();
  await session.bash(echo);
  expect(session.reviewer.requests).toHaveLength(3);
  await session.stop();
});

test('a new instruction during review prevents an old allow from running or being reused', async () => {
  const session = await reviewSession();
  const verdict = Promise.withResolvers<void>();
  session.reviewer.waits = verdict.promise;
  session.reviewer.reply = allow;
  const result = session.bash(echo);
  while (!session.reviewer.requests.length) await Bun.sleep(1);
  await session.input('Stop.');
  verdict.resolve();
  expect(await result).toContain('Check the latest instructions');
  await session.bash(echo);
  expect(session.reviewer.requests).toHaveLength(2);
  await session.stop();
});

test('a dialog timeout asks for a conversation decision without recording a decline', async () => {
  const session = await reviewSession();
  session.reviewer.reply = review;
  session.user.answers = new Promise(() => {});
  const deadline = new AbortController();
  const timeout = spyOn(AbortSignal, 'timeout')
    .mockReturnValueOnce(new AbortController().signal)
    .mockReturnValueOnce(deadline.signal);
  try {
    const result = session.bash(echo);
    while (!session.dialogs.length) await Bun.sleep(1);
    expect(session.user.timeout).toBe(60_000);
    expect(session.dialogs[0]).toContain('Deletes work.');
    deadline.abort();
    expect(await result).toContain(
      'did not answer within 60 seconds. Deletes work. Ask the user in the conversation',
    );
    expect(session.entries).toEqual([]);
    expect(logLines()[0]).toMatchObject({
      verdict: 'review',
      source: 'dialog_timeout',
      decision: 'reject',
      dialogDurationMs: expect.any(Number),
    });
  } finally {
    timeout.mockRestore();
    await session.stop();
  }
});

test('without dialogs, auto review can allow but only the user can resolve a review', async () => {
  const session = await reviewSession();
  session.user.hasUI = false;
  session.reviewer.reply = allow;
  expect(await session.bash(echo)).toBe('ran\n');
  session.reviewer.reply = review;
  expect(await session.bash({ ...echo, command: 'echo another' })).toContain(
    'no interactive UI. Deletes work. Ask the user in the conversation',
  );
  expect(logLines()[1]).toMatchObject({ verdict: 'review', decision: 'reject', source: 'no_ui' });
  expect(session.dialogs).toEqual([]);
  expect(session.entries).toEqual([]);
  await session.stop();
});

test.each([true, false])('a failed restart prevents auto approval (hasUI=%s)', async (hasUI) => {
  const session = await reviewSession();
  session.user.hasUI = hasUI;
  session.user.approves = true;
  session.reviewer.reply = allow;
  const verdict = Promise.withResolvers<void>();
  session.reviewer.waits = verdict.promise;
  const result = session.bash(echo);
  while (!session.reviewer.requests.length) await Bun.sleep(1);
  rmSync(configPath);
  await session.restart();
  verdict.resolve();
  expect(await result).toContain(hasUI ? 'ran\n' : 'Ask the user to restore the sandbox');
  expect(logLines()[0]).toMatchObject({ verdict: 'allow', source: hasUI ? 'user' : 'no_ui' });
  expect(session.dialogs).toHaveLength(hasUI ? 1 : 0);
  await session.stop();
});
