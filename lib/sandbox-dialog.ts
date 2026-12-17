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

const DIALOG_TIMEOUT_MS = 60_000;
const SANDBOX_UNAVAILABLE =
  'The sandbox is unavailable, so only the user can approve this command.';

async function confirm(
  command: string,
  justification: string,
  ctx: Pick<ExtensionContext, 'cwd' | 'ui'>,
  signal: AbortSignal,
  reviewReason: string | undefined,
) {
  const escapes = [command, ctx.cwd, justification, reviewReason ?? ''].some((field) =>
    hidden.test(field),
  );
  const show = (field: string) => indented(escapes ? escaped(field) : field);
  const approved = await ctx.ui.confirm(
    'Run this command outside the sandbox?',
    [
      `Command:\n${show(command)}`,
      `Directory:\n${show(ctx.cwd)}`,
      `Reason:\n${show(justification)}`,
      reviewReason === undefined ? SANDBOX_UNAVAILABLE : `Auto review:\n${show(reviewReason)}`,
      ...(escapes
        ? [
            '\nControl and formatting characters are shown as \\x or \\u{} escapes, and each backslash as \\\\.',
          ]
        : []),
      '\nIt runs with your full permissions. If it already ran inside the sandbox, that attempt may have left partial changes.',
    ].join('\n'),
    { signal, timeout: DIALOG_TIMEOUT_MS },
  );
  // In RPC mode Pi passes on the client's answer without checking its type.
  return approved === true;
}

type DialogResult =
  | { source: 'user'; approved: boolean }
  | { source: 'no_ui' | 'dialog_timeout' | 'dialog_error'; message: string };

export async function approveUnsandboxed(
  command: string,
  justification: string,
  ctx: Pick<ExtensionContext, 'cwd' | 'ui' | 'hasUI'>,
  signal: AbortSignal,
  reviewReason: string | undefined,
): Promise<DialogResult> {
  const ask =
    reviewReason === undefined
      ? `${SANDBOX_UNAVAILABLE} Ask the user to restore the sandbox or approve the command in an interactive session.`
      : `${reviewReason} Ask the user in the conversation whether to run this command outside the sandbox. Retry only after they approve.`;
  if (!ctx.hasUI)
    return {
      source: 'no_ui',
      message: `Pi blocked this command because there is no interactive UI. ${ask}`,
    };

  // Pi returns false for both a timeout and a decline. Only a decline belongs in history.
  const deadline = AbortSignal.timeout(DIALOG_TIMEOUT_MS);
  const combined = AbortSignal.any([signal, deadline]);
  const closed = new Promise<false>((resolve) =>
    combined.addEventListener('abort', () => resolve(false), { once: true }),
  );
  try {
    const approved = await Promise.race([
      confirm(command, justification, ctx, combined, reviewReason),
      closed,
    ]);
    if (deadline.aborted)
      return {
        source: 'dialog_timeout',
        message: `Pi blocked this command because the user did not answer within 60 seconds. ${ask}`,
      };
    return { source: 'user', approved };
  } catch (error) {
    return {
      source: 'dialog_error',
      message: `Pi blocked this command because the approval dialog failed (${error}). ${ask}`,
    };
  }
}
