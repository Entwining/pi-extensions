import { expect, test } from 'bun:test';
import { createBashTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import bashTimeout from './bash-timeout';

const handlers = new Map<string, (event: unknown) => unknown>();
bashTimeout({
  on: (event: string, handler: (event: unknown) => unknown) => {
    handlers.set(event, handler);
  },
} as unknown as ExtensionAPI);
const toolCall = (toolName: string, input: Record<string, unknown>) => {
  handlers.get('tool_call')?.({ type: 'tool_call', toolCallId: 'call', toolName, input });
  return input;
};
const toolResult = (input: Record<string, unknown>, result: { text: string; isError: boolean }) =>
  handlers.get('tool_result')?.({
    type: 'tool_result',
    toolCallId: 'call',
    toolName: 'bash',
    input,
    isError: result.isError,
    content: [{ type: 'text', text: result.text }],
  });
// What Pi's bash tool reports for a command, with the default in place of the
// timeout this call set.
async function report(command: string, timeout: number) {
  const outcome = await createBashTool(process.cwd())
    .execute('call', { command, timeout })
    .then(
      ({ content: [part], isError }) => ({
        text: part?.type === 'text' ? part.text : '',
        isError: isError === true,
      }),
      (error: Error) => ({ text: error.message, isError: true }),
    );
  return {
    ...outcome,
    text: outcome.text.replace(`after ${timeout} seconds`, 'after 1800 seconds'),
  };
}
const timedOut = report('sleep 5', 0.1);

test('gives the default only to a bash call that sets no timeout', () => {
  expect(toolCall('bash', { command: 'make' })).toEqual({ command: 'make', timeout: 1800 });
  for (const timeout of [5, 3600]) {
    expect(toolCall('bash', { command: 'make', timeout })).toEqual({ command: 'make', timeout });
  }
  expect(toolCall('powershell', { command: 'Get-Date' })).toEqual({ command: 'Get-Date' });
});

// Pi lists a tool here only when its definition has rules.
const sessions: Record<string, string[]>[] = [{ bash: ['Existing rule.'] }, {}];
test.each(sessions)('states the default among the rules of the bash tool', (toolGuidelines) => {
  const existing = [...(toolGuidelines.bash ?? [])];
  handlers.get('before_agent_start')?.({ systemPromptOptions: { toolGuidelines } });
  expect(toolGuidelines).toEqual({
    bash: [...existing, expect.stringMatching(/1800 seconds.*Set timeout/)],
  });
});

test('says in the timeout of a call that set none that the default applied', async () => {
  const backgroundWriter = report('(while :; do echo tick; sleep 0.05; done) & exit 0', 0.3);
  for (const result of [await timedOut, await backgroundWriter]) {
    expect(toolResult(toolCall('bash', { command: 'make' }), result)).toEqual({
      content: [
        { type: 'text', text: result.text },
        { type: 'text', text: expect.stringMatching(/default of 1800 seconds.*Set timeout/) },
      ],
    });
  }
  expect(
    toolResult(toolCall('bash', { command: 'make', timeout: 1800 }), await timedOut),
  ).toBeUndefined();
});

test('leaves a call alone whose output holds an earlier timeout', async () => {
  const print = `printf '%s' '${(await timedOut).text}'`;
  for (const command of [print, `${print}; exit 1`]) {
    const result = await report(command, 5);
    expect(result.text).toContain('Command timed out after 1800 seconds');
    expect(toolResult(toolCall('bash', { command: 'make' }), result)).toBeUndefined();
  }
});
