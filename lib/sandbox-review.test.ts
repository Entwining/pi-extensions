import { expect, spyOn, test } from 'bun:test';
import { reviewEscalation, keptMessages, parseVerdict } from './sandbox-review';

test.each([
  { reply: '{"reason": "a test run", "verdict": "allow"}', verdict: 'allow' },
  {
    reply: 'It runs the suite.\n```json\n{"reason": "r", "verdict": "allow"}\n```',
    verdict: 'allow',
  },
  { reply: '{"reason": "r", "verdict": "check", "check": []}', verdict: 'review' },
  // Anything after the verdict, or a second verdict, leaves it unsettled.
  { reply: '{"reason": "r", "verdict": "allow"} Actually, wait.', verdict: 'review' },
  {
    reply: 'First {"verdict": "review"}, then {"reason": "r", "verdict": "allow"}',
    verdict: 'review',
  },
  { reply: '', verdict: 'review' },
])('reads $reply as $verdict', ({ reply, verdict }) => {
  expect(parseVerdict(reply).verdict).toBe(verdict);
});

test('keeps the first message and the newest that fit, each clipped to its head and tail', () => {
  const long = `${'a'.repeat(20_000)}${'z'.repeat(10_000)}`;
  const kept = keptMessages(['Fix the build.', ...Array(10).fill(long), 'Do not push.']);
  expect(kept).toHaveLength(12);
  expect(kept[0]).toBe('Fix the build.');
  expect(kept[1]).toBeUndefined();
  expect(kept.at(-1)).toBe('Do not push.');
  const clipped = kept.at(-2)!;
  expect(JSON.stringify(clipped).length).toBeLessThanOrEqual(16_000);
  expect(clipped).toStartWith('a');
  expect(clipped).toEndWith('z');
  expect(clipped).toContain('characters left out');
  const sizes = kept.flatMap((text) => (text === undefined ? [] : [JSON.stringify(text).length]));
  expect(sizes.reduce((sum, size) => sum + size)).toBeLessThanOrEqual(64_000);
});

const reviewContext = (streamSimple: () => unknown) =>
  ({
    cwd: '/',
    model: { provider: 'test', id: 'reviewer' },
    sessionManager: { getBranch: () => [] },
    modelRegistry: { streamSimple },
  }) as unknown as Parameters<typeof reviewEscalation>[1];

test('does not review a command it would have to clip', async () => {
  const ctx = reviewContext(() => {
    throw new Error('the model was asked');
  });
  const command = `echo ${'x'.repeat(40_000)}`;
  expect(await reviewEscalation({ command, justification: 'j' }, ctx, undefined)).toEqual({
    verdict: 'review',
    reason: 'command too long to review whole',
    failure: 'command too long to review whole',
  });
});

test('a verdict that comes after the deadline does not count', async () => {
  const deadline = spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
  try {
    const ctx = reviewContext(() => ({
      result: async () => ({
        stopReason: 'stop',
        content: [{ type: 'text', text: '{"reason": "r", "verdict": "allow"}' }],
      }),
    }));
    expect(await reviewEscalation({ command: 'ls', justification: 'j' }, ctx, undefined)).toEqual({
      verdict: 'review',
      reason: 'timeout',
      failure: 'timeout',
    });
  } finally {
    deadline.mockRestore();
  }
});

test('a reply cut short has not settled on a verdict', async () => {
  const ctx = reviewContext(() => ({
    result: async () => ({
      stopReason: 'length',
      content: [{ type: 'text', text: '{"reason": "r", "verdict": "allow"}' }],
    }),
  }));
  expect(await reviewEscalation({ command: 'ls', justification: 'j' }, ctx, undefined)).toEqual({
    verdict: 'review',
    reason: 'stopped: length',
    failure: 'stopped: length',
  });
});
