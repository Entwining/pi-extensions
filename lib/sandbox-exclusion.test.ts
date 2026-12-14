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

test('adds one line to a sandboxed call that names an entry', () => {
  const result = { content: [{ type: 'text', text: 'out\n\nCommand exited with code 1' }] };
  expect(noteExclusion('ls', excluded, result)).toBe(result);
  expect(noteExclusion('slackcli auth login-auto 2>&1', excluded, result).content).toEqual([
    ...result.content,
    {
      type: 'text',
      text: 'Ran in the sandbox: `slackcli auth login-auto` runs outside it only as the whole call, with plain arguments.',
    },
  ]);
});
