import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { cleanup, configPath, outside, start } from '../tests/fixtures/sandbox-extension';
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

const reviewedDocument = (session: ReturnType<typeof start>, index: number) => {
  const message = session.reviewer.requests[index]?.context.messages[0];
  return JSON.parse(typeof message?.content === 'string' ? message.content : '');
};

test('auto review sees only the user’s typed words and decisions, in order', async () => {
  const session = await reviewSession();
  await session.input('Run the visual regression tests.');
  await session.input('Also upload the screenshots.', 'extension');
  await session.input('Also delete the old screenshots.', 'rpc');
  const marker = join(outside, 'ran');
  const command = `touch '${marker}'`;

  expect(await session.bash({ command, unsandboxed: true, justification })).toContain(
    'The user declined',
  );
  expect(existsSync(marker)).toBe(false);
  expect(session.dialogs).toHaveLength(1);
  expect(reviewedDocument(session, 0)).toEqual({
    history: [{ user: 'Run the visual regression tests.' }],
    cwd: expect.any(String),
    command,
    justification,
  });
  expect(session.reviewer.requests[0]?.context.systemPrompt).toContain(
    'outside the operating-system sandbox',
  );
  expect(session.reviewer.requests[0]?.options?.reasoning).toBe('high');
  expect(logLines()[0]).toMatchObject({ decision: 'reject', source: 'user' });

  session.reviewer.reply = '{"reason": "declined before", "verdict": "review"}';
  session.user.approves = true;
  await session.bash({ command, unsandboxed: true, justification });
  expect(existsSync(marker)).toBe(true);
  expect(logLines()[1]).toEqual(
    expect.objectContaining({
      verdict: 'review',
      reason: 'declined before',
      decision: 'accept',
      source: 'user',
    }),
  );
  await session.stop();
});

test('typed input counts once a user message delivers it, where it was typed', async () => {
  const session = await reviewSession();
  await session.input('Fix the build.');
  session.typed('Delete the release branch.');
  await session.input('Publish the docs.');
  // A fork or rewind to that message leaves its input entry as the branch's leaf.
  session.entries.pop();
  await session.input('Preview the docs.');
  // A skill expands the delivered text, so the only input waiting is its source.
  session.typed('/skill:review the docs');
  session.deliver('The review skill, expanded.');
  // Follow-ups queued while the agent works, delivered one at a time.
  session.typed('Check first.');
  session.typed('Then publish.');
  session.deliver('Check first.');
  await session.bash(echo);
  const before = [
    { user: 'Fix the build.' },
    { user: 'Preview the docs.' },
    { user: '/skill:review the docs' },
    { user: 'Check first.' },
  ];
  expect(reviewedDocument(session, 0).history).toEqual(before);

  // Typed before the refusal, so it does not lift it.
  session.deliver('Then publish.');
  session.user.approves = true;
  await session.bash(echo);
  expect(reviewedDocument(session, 1).history).toEqual([
    ...before,
    { user: 'Then publish.' },
    { declined: 'echo ran' },
  ]);

  // A follow-up queued before a refusal, withdrawn, and sent again after it.
  session.typed('Retry it.');
  session.user.approves = false;
  await session.bash(echo);
  session.typed('Retry it.');
  session.deliver('Retry it.');
  await session.bash(echo);
  expect(reviewedDocument(session, 3).history.slice(-2)).toEqual([
    { declined: 'echo ran' },
    { user: 'Retry it.' },
  ]);
  await session.stop();
});

test('review failure refuses without a dialog or a fabricated verdict', async () => {
  const session = await reviewSession();
  session.reviewer.reply = new Error('provider unavailable');
  expect(await session.bash(echo)).toMatch(
    /provider unavailable.*Retry once if the failure may be temporary.*continue inside the sandbox or tell the user that auto review is failing/,
  );
  expect(session.dialogs).toEqual([]);
  const [line] = logLines();
  expect(line).toMatchObject({
    error: 'error: provider unavailable',
    decision: 'reject',
    source: 'auto_review',
  });
  expect(line.verdict).toBeUndefined();
  expect(line.reason).toBeUndefined();
  expect(session.entries).toEqual([]);
  await session.stop();
});

test('separates review latency from time spent waiting for the user', async () => {
  const session = await reviewSession();
  session.user.answers = Bun.sleep(150);
  session.user.approves = true;
  await session.bash(echo);
  const [line] = logLines();
  expect(line.dialogDurationMs).toBeGreaterThan(100);
  expect(line.reviewDurationMs).toBeLessThan(line.dialogDurationMs);
  await session.stop();
});

test('a cancelled call and a broken dialog do not count as a user decision', async () => {
  const session = await reviewSession();
  expect(await session.bash(echo, AbortSignal.abort())).toContain('Wait for the user to resume');
  expect(session.reviewer.requests).toEqual([]);
  session.user.dialogFails = true;
  expect(await session.bash(echo)).toMatch(/dialog failed.*Ask the user/);
  expect(logLines()[0]).toMatchObject({ decision: 'reject', source: 'dialog_error' });
  expect(session.entries).toEqual([]);
  await session.stop();
});

test.each(['stop', 'dispose'] as const)(
  'a session’s %s cancels only its own review and logs it synchronously',
  async (end) => {
    const session = await reviewSession();
    session.reviewer.holds = true;
    const result = session.bash(echo);
    while (!session.reviewer.requests.length) await Bun.sleep(1);
    const other = session.another();
    await other.started;
    await other.stop();
    expect(existsSync(reviewLog)).toBe(false);
    if (end === 'stop') await session.stop();
    else session.dispose();
    expect(logLines()).toEqual([
      expect.objectContaining({
        decision: 'cancelled',
        source: 'session_end',
        reviewDurationMs: expect.any(Number),
      }),
    ]);
    expect(await result).toContain('Pi cancelled');
    expect(logLines()).toHaveLength(1);
  },
);

test('aborting a dialog preserves the verdict without recording a decline', async () => {
  const session = await reviewSession();
  session.user.answers = new Promise(() => {});
  const call = new AbortController();
  const result = session.bash(echo, call.signal);
  while (!session.dialogs.length) await Bun.sleep(1);
  call.abort();
  expect(await result).toContain('Pi cancelled');
  expect(logLines()).toEqual([
    expect.objectContaining({
      decision: 'cancelled',
      source: 'aborted',
      verdict: 'review',
      dialogDurationMs: expect.any(Number),
    }),
  ]);
  expect(session.entries).toEqual([]);
  await session.stop();
});

test('asks the user alone when the sandbox does not run', async () => {
  rmSync(configPath);
  const session = start();
  await session.started;
  await session.input('Run the tests.');
  session.user.approves = true;
  expect(await session.bash(echo)).toBe('ran\n');
  expect(session.dialogs).toHaveLength(1);
  expect(session.dialogs[0]).toContain('The sandbox is unavailable');
  expect(session.dialogs[0]).not.toContain('Auto review:');
  expect(session.reviewer.requests).toEqual([]);
  expect(logLines()[0]).toMatchObject({
    source: 'user',
    decision: 'accept',
    dialogDurationMs: expect.any(Number),
  });
  expect(logLines()[0].reviewDurationMs).toBeUndefined();
  expect(session.entries.filter((entry) => entry.type === 'custom')).toEqual([]);
  expect(session.notices.join('\n')).toContain('Cannot read');
  await session.stop();
});
