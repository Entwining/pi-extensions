import { existsSync, readFileSync, rmSync } from 'node:fs';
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

  // The user answers first, so the allow comes too late and the declined command does not run.
  expect(await session.bash({ command, unsandboxed: true, justification })).toContain(
    'was not approved',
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
  expect(await logLines(1)).toEqual([
    expect.objectContaining({
      session: session.sessionId,
      toolCallId: 'fixture',
      model: 'test/reviewer',
      verdict: 'allow',
      answer: 'declined',
      ms: expect.any(Number),
    }),
  ]);

  session.reviewer.reply = '{"reason": "declined before", "verdict": "review"}';
  session.user.approves = true;
  await session.bash({ command, unsandboxed: true, justification });
  expect(existsSync(marker)).toBe(true);
  expect((await logLines(2))[1]).toEqual(
    expect.objectContaining({ verdict: 'review', reason: 'declined before', answer: 'approved' }),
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

test('a review that fails before the user answers closes the dialog and refuses the command', async () => {
  const session = await reviewSession();
  session.reviewer.reply = new Error('provider unavailable');
  // The user never answers.
  session.user.answers = new Promise(() => {});
  session.user.approves = true;
  expect(await session.bash(echo)).toContain(
    'Auto review reached no verdict on running this command outside the sandbox (error: provider unavailable), so it did not run.',
  );
  expect(session.dialogs).toHaveLength(1);
  expect(session.notices).toEqual([expect.stringContaining('instead of waiting for your answer')]);
  expect(await logLines(1)).toEqual([
    expect.objectContaining({
      verdict: 'review',
      failure: 'error: provider unavailable',
      answer: 'refused',
    }),
  ]);
  // A refusal is not the user's, so auto review does not read it as a declined command.
  expect(session.entries.filter((entry) => entry.type === 'custom')).toEqual([]);
  await session.stop();
});

test('logs how long the review took, not how long the user took to answer', async () => {
  const session = await reviewSession();
  session.reviewer.reply = '{"reason": "r", "verdict": "review"}';
  session.user.answers = Bun.sleep(300);
  session.user.approves = true;
  await session.bash(echo);
  expect((await logLines(1))[0].ms).toBeLessThan(300);
  await session.stop();
});

test('only the user’s answer counts as a decision', async () => {
  const session = await reviewSession();
  // An aborted call's dialog closes before the user can answer, so it is not reviewed.
  expect(await session.bash(echo, AbortSignal.abort())).toContain('was not approved');
  expect(session.reviewer.requests).toEqual([]);

  session.user.dialogFails = true;
  expect(await session.bash(echo)).toContain('The dialog failed.');
  expect(await logLines(1)).toEqual([expect.objectContaining({ answer: 'failed' })]);
  session.user.dialogFails = false;
  await session.bash(echo);
  expect(reviewedDocument(session, 1).history).toEqual([]);
  await session.stop();
});

test.each(['stop', 'dispose'] as const)(
  'a session’s %s logs its own unfinished reviews at once',
  async (end) => {
    const session = await reviewSession();
    session.reviewer.holds = true;
    session.user.approves = true;
    expect(await session.bash(echo)).toBe('ran\n');
    const other = session.another();
    await other.started;
    await other.stop();
    expect(existsSync(reviewLog)).toBe(false);
    // An SDK host can dispose a session without a shutdown event.
    if (end === 'stop') await session.stop();
    else session.dispose();
    expect(await logLines(1)).toEqual([
      expect.objectContaining({ answer: 'approved', verdict: 'review', failure: 'session ended' }),
    ]);
  },
);

test.each([
  { review: 'still running', logged: { verdict: 'review', failure: 'session ended' } },
  { review: 'answered', logged: { verdict: 'review', reason: 'question for the user' } },
])(
  'a session disposed while the dialog is open logs its review at once, $review',
  async ({ review, logged }) => {
    const session = await reviewSession();
    session.reviewer.holds = review === 'still running';
    session.reviewer.reply = '{"reason": "question for the user", "verdict": "review"}';
    session.user.answers = new Promise(() => {});
    const call = new AbortController();
    const result = session.bash(echo, call.signal);
    while (session.reviewer.requests.length === 0) await Bun.sleep(1);
    await Bun.sleep(5);
    session.dispose();
    const read = () => readFileSync(reviewLog, 'utf8').trim().split('\n');
    expect(read().map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({ answer: 'aborted', ...logged }),
    ]);
    // Pi aborts the session's calls, which closes the dialog.
    call.abort();
    expect(await result).toContain('was not approved');
    await Bun.sleep(20);
    expect(read()).toHaveLength(1);
  },
);

test('asks the user alone when the sandbox does not run', async () => {
  rmSync(configPath);
  const session = start();
  await session.started;
  await session.input('Run the tests.');
  session.user.approves = true;
  expect(await session.bash(echo)).toBe('ran\n');
  expect(session.dialogs).toHaveLength(1);
  expect(session.reviewer.requests).toEqual([]);
  expect(existsSync(reviewLog)).toBe(false);
  expect(session.entries.filter((entry) => entry.type === 'custom')).toEqual([]);
  expect(session.notices.join('\n')).toContain('Cannot read');
  await session.stop();
});
