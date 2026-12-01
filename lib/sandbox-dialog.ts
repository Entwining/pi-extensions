import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

// The terminal would act on control and formatting characters other than a
// newline, or show them like other text, so a command could hide part of
// itself. When a field holds any, every field shows them as escapes and
// doubles its backslashes, which keeps different texts apart.
const hidden = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const escaped = (text: string) =>
  text.replace(/(?!\n)[\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => {
    if (char === '\\') return '\\\\';
    // A match is one code point.
    const code = char.codePointAt(0)!.toString(16);
    return code.length > 2 ? `\\u{${code}}` : `\\x${code.padStart(2, '0')}`;
  });
// Each line of a field is indented, so a field cannot pass for another's label.
const indented = (text: string) => text.replaceAll(/^/gm, '  ');

// `asking` runs when the dialog opens, with the justification it shows, and
// can return a signal that closes the dialog. Resolves to the user's answer.
export async function approveUnsandboxed(
  command: string,
  justification: string | undefined,
  ctx: Pick<ExtensionContext, 'cwd' | 'hasUI' | 'ui'>,
  signal: AbortSignal | undefined,
  asking?: (justification: string) => AbortSignal | undefined,
) {
  if (!justification?.trim()) {
    throw new Error(
      'A command outside the sandbox needs a justification to show the user, so it did not run.',
    );
  }
  if (!ctx.hasUI) {
    throw new Error(
      'Running a command outside the sandbox needs the user to approve it, and this session has no interactive UI to ask, so it did not run.',
    );
  }
  const closing = asking?.(justification);
  const escapes = [command, ctx.cwd, justification].some((field) => hidden.test(field));
  const show = (field: string) => indented(escapes ? escaped(field) : field);
  const approved = await ctx.ui.confirm(
    'Run this command outside the sandbox?',
    [
      `Command:\n${show(command)}`,
      `Directory:\n${show(ctx.cwd)}`,
      `Reason:\n${show(justification)}`,
      ...(escapes
        ? [
            '\nControl and formatting characters are shown as \\x or \\u{} escapes, and each backslash as \\\\.',
          ]
        : []),
      '\nIt runs with your full permissions. If it already ran inside the sandbox, that attempt may have left partial changes.',
    ].join('\n'),
    { signal: closing && signal ? AbortSignal.any([signal, closing]) : (closing ?? signal) },
  );
  // In RPC mode Pi passes on the client's answer without checking its type.
  return approved === true;
}
