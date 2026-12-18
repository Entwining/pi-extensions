import { expect, test } from 'bun:test';
import { isExcluded, noteExclusion, plainWords } from './sandbox-exclusion';

const excluded = [['slackcli', 'auth', 'login-auto']];

test('reads plain words as the shell would pass them', () => {
  expect(plainWords('slackcli auth login-auto')).toEqual(['slackcli', 'auth', 'login-auto']);
  expect(plainWords(` gh 'pr view' x"~/a b"=c `)).toEqual(['gh', 'pr view', 'x~/a b=c']);
  for (const entry of ['', ' ', 'a\tb', 'a; b', 'a | b', 'a > out', 'a*', `a "b`, 'a ~', 'a =b'])
    expect(plainWords(entry)).toBeUndefined();
});

test.each([
  'slackcli auth login-auto',
  'slackcli auth login-auto --headless --workspace-url https://example.slack.com',
  `slackcli auth login-auto --workspace-url "https://example.slack.com/a b" --x='~'`,
  `'slackcli' "auth" login-auto `,
  'slackcli auth login-auto a/b:c=d,e@f%20+g.h_i',
])('runs %j outside the sandbox', (command) => {
  expect(isExcluded(command, excluded)).toBe(true);
});

test.each([
  'slackcli auth login-auto-x',
  'slackcli auth login',
  'slackcli search messages x',
  'timeout 120 slackcli auth login-auto',
  'FOO=1 slackcli auth login-auto',
  'slackcli auth login-auto 2>&1',
  'slackcli auth login-auto | tail -5',
  'slackcli auth login-auto >/dev/null',
  'slackcli auth login-auto; id',
  'slackcli auth login-auto && id',
  'slackcli auth login-auto &',
  'slackcli auth login-auto\nid',
  'slackcli auth login-auto #x',
  'slackcli auth login-auto $HOME',
  'slackcli auth login-auto "$HOME"',
  'slackcli auth login-auto `id`',
  "slackcli auth login-auto $'\\x41'",
  'slackcli auth login-auto "a\\"b"',
  'slackcli auth login-auto x\\;id',
  'slackcli auth login-auto *',
  'slackcli auth login-auto {a,b}',
  'slackcli auth login-auto ~',
  'slackcli auth login-auto a=~/x',
  'slackcli auth login-auto =ls',
  'slackcli auth login-auto <(id)',
  'slackcli auth login-auto !!',
  `slackcli auth login-auto 'x`,
])('keeps %j in the sandbox', (command) => {
  expect(isExcluded(command, excluded)).toBe(false);
});

test.each([
  'echo tool',
  'tool-helper --check',
  'cat ~/.tool/config',
  'echo ready # tool status',
  'slackcli auth login-auto-x',
])('omits the exclusion note for %j', (command) => {
  const result = { content: [] };
  expect(noteExclusion(command, [['tool'], ...excluded], result)).toBe(result);
});

test.each([
  'slackcli auth login-auto 2>&1',
  'cd /tmp && slackcli auth login-auto|tail',
  `'slackcli'  "auth" login-auto "$HOME"`,
])('adds one line when %j invokes an excluded command in the sandbox', (command) => {
  const result = { content: [{ type: 'text', text: 'out\n\nCommand exited with code 1' }] };
  expect(noteExclusion(command, excluded, result).content).toEqual([
    ...result.content,
    {
      type: 'text',
      text: 'Ran in the sandbox: `slackcli auth login-auto` runs outside it only as the whole call, with plain arguments.',
    },
  ]);
});
