import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';

// Matches a call against the policy's `excludedCommands`. A call leaves the
// sandbox only when it is one excluded command with plain arguments: words of
// letters, digits, and URL or path punctuation, which may be quoted and then
// also hold spaces and `~`. Bash and zsh expand none of these words, so
// anything else, such as an operator, a redirect, a newline, a variable, or a
// `~` outside quotes, keeps the call sandboxed.

const part = String.raw`[\w\-./:=,@%+]|'[\w\-./:=,@%+~ ]*'|"[\w\-./:=,@%+~ ]*"`;
// zsh replaces a word that starts with `=` by the path of the program it names.
const word = `(?!=)(?:${part})+`;
const line = new RegExp(`^ *(?:${word}(?: +|$))+$`);
const words = new RegExp(word, 'g');

// Returns the words the shell would pass for a command of plain words.
export function plainWords(command: string) {
  if (!line.test(command)) return undefined;
  return [...command.matchAll(words)].map(([text]) => text.replace(/'([^']*)'|"([^"]*)"/g, '$1$2'));
}

export function isExcluded(command: string, excluded: readonly string[][]) {
  const args = excluded.length ? plainWords(command) : undefined;
  return excluded.some(
    (entry) => args && entry.length <= args.length && entry.every((w, i) => args[i] === w),
  );
}

// Quote a word again if removing its quotes changed how the shell would read it.
const bareWord = new RegExp(`^${word}$`);

function exclusionGuideline(excluded: readonly string[][]) {
  let names = '';
  for (const entry of excluded) {
    const command = entry.map((arg) => (bareWord.test(arg) ? arg : JSON.stringify(arg))).join(' ');
    const next = names ? `${names}, \`${command}\`` : `\`${command}\``;
    if (next.length <= 256) names = next;
  }
  const examples = names ? ` (including ${names})` : '';
  return `Excluded commands${examples} run outside the sandbox automatically, but only as the whole bash call with plain arguments. Pipelines, compound commands, redirects and shell or regex punctuation, even quoted, such as \`|\`, \`\\\`, \`*\`, \`()\`, \`[]\` or \`{}\`, keep the call sandboxed, where a denied command in a pipeline can look like empty output with exit status 0. When the sandbox would block one, run it alone and use its own options to choose a directory or limit output.`;
}

export function registerExclusionRule(
  pi: Pick<ExtensionAPI, 'on'>,
  excludedFor: (owner: ExtensionContext['sessionManager']) => readonly string[][] | undefined,
) {
  pi.on('before_agent_start', ({ systemPromptOptions: { toolGuidelines } }, ctx) => {
    const excluded = excludedFor(ctx.sessionManager);
    if (excluded?.length) (toolGuidelines.bash ??= []).push(exclusionGuideline(excluded));
  });
}

// Look for plain words at the start of a command, including after a shell
// separator. This hint need not parse the shell and never grants an exclusion.
const commandHead = new RegExp(
  String.raw`(?:^|[;&|\n])[ \t]*(${word}(?: +${word})*)(?=$|[ \t\n;&|<>])`,
  'g',
);

// Tells the model why a call that invokes an excluded command ran in the
// sandbox, whose denial would otherwise look like the command's own failure.
// One line, so the command's output and exit code stay in Pi's collapsed view.
export function noteExclusion<Result extends { content: { type: string }[] }>(
  command: string,
  excluded: readonly string[][] = [],
  result: Result,
) {
  const heads = Array.from(command.matchAll(commandHead), (match) => plainWords(match[1]!));
  const named = excluded
    .filter((entry) => heads.some((args) => entry.every((w, i) => args?.[i] === w)))
    .map((entry) => entry.join(' '));
  if (!named.length) return result;
  const text = `Ran in the sandbox: ${named.map((entry) => `\`${entry}\``).join(', ')} runs outside it only as the whole call, with plain arguments.`;
  return { ...result, content: [...result.content, { type: 'text', text }] };
}
