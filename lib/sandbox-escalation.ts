import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { approveUnsandboxed } from './sandbox-dialog';
import { DECLINED_COMMAND, USER_MESSAGE, reviewEscalation, type Verdict } from './sandbox-review';
import { POLICY_SOURCE } from './sandbox-review-policy';
import { Type } from 'typebox';

export const escalationParameters = {
  unsandboxed: Type.Optional(
    Type.Boolean({
      description:
        'Run this command outside the OS sandbox, only after the sandbox blocked it. It runs only once the exact command is approved.',
    }),
  ),
  justification: Type.Optional(
    Type.String({
      description:
        'Required with unsandboxed: why the command must run outside the sandbox, such as the denial it hit. Shown to the user.',
    }),
  ),
};

export const escalationGuideline =
  'If the OS sandbox blocks a bash command the task needs (such as Operation not permitted on a path or socket), retry that command with unsandboxed: true and a justification naming the denial; each such command runs only if it is approved.';

type ApprovalContext = Pick<
  ExtensionContext,
  'cwd' | 'hasUI' | 'ui' | 'model' | 'modelRegistry' | 'sessionManager' | 'thinkingLevel'
>;
type Owner = ExtensionContext['sessionManager'];

// Wraps the dialog for commands outside the sandbox. Auto review answers each
// request while the dialog asks about it; an allow that comes before the
// user's answer closes the dialog and the command runs. The verdict, the
// answer, and the time taken go to `extensions/sandbox-review.jsonl` in Pi's
// agent directory. Auto review sees only requests from a session whose sandbox
// `runs`: one made because the sandbox could not start stays the user's alone.
export function escalationApproval(
  pi: Pick<ExtensionAPI, 'appendEntry' | 'on'>,
  agentDir: string,
  runs: (owner: Owner) => boolean,
) {
  const logPath = join(agentDir, 'extensions', 'sandbox-review.jsonl');
  const recorded = new WeakSet<Owner>();
  // Answered requests whose review is still running, by session, each with
  // the write of its log line.
  const pending = new Map<AbortController, { owner: Owner; finish: (verdict: Verdict) => void }>();

  // Only the user's typed messages carry their authority; an extension's or an
  // RPC client's do not. Skills expand after every input handler has run, but
  // each handler receives the text earlier ones returned, so this package
  // loads sandbox.ts before inline-skill-invocation.ts, which rewrites input.
  pi.on('input', (event, ctx) => {
    if (event.source === 'interactive' && recorded.has(ctx.sessionManager))
      pi.appendEntry(USER_MESSAGE, { text: event.text });
  });

  return {
    // Called before the sandbox starts, so the first message, often the task,
    // is recorded.
    start(ctx: Pick<ExtensionContext, 'sessionManager'>) {
      recorded.add(ctx.sessionManager);
    },

    async approve(
      command: string,
      justification: string | undefined,
      ctx: ApprovalContext,
      signal: AbortSignal | undefined,
      { toolCallId, prefix }: { toolCallId: string; prefix: string | undefined },
    ) {
      let reviewing:
        | {
            line: object;
            started: number;
            owner: Owner;
            result: Promise<Verdict>;
            stopped: AbortController;
          }
        | undefined;
      // A dialog that fails, or that the call's abort closes, is not the user's answer.
      let answer: 'approved' | 'declined' | 'aborted' | 'failed' | 'auto' = 'failed';
      let allowed: Verdict | undefined;
      try {
        const approved = await approveUnsandboxed(command, justification, ctx, signal, (shown) => {
          // An aborted call's dialog closes before the user can answer.
          if (signal?.aborted || !runs(ctx.sessionManager)) return undefined;
          const started = Date.now();
          // Read while the dialog opens: the session may be replaced before it closes.
          const line = {
            at: new Date(started).toISOString(),
            session: ctx.sessionManager.getSessionId(),
            toolCallId,
            policy: POLICY_SOURCE,
            model: ctx.model && `${ctx.model.provider}/${ctx.model.id}`,
            thinking: ctx.thinkingLevel,
            ...(prefix ? { prefix } : {}),
          };
          const stopped = new AbortController();
          const result = reviewEscalation(
            { command, justification: shown },
            ctx,
            signal ? AbortSignal.any([signal, stopped.signal]) : stopped.signal,
          );
          reviewing = { line, started, owner: ctx.sessionManager, result, stopped };
          const closing = new AbortController();
          // Pi settles a dialog in the task that takes the user's answer, so an
          // allow counts only if it closed the dialog before any answer.
          void result.then((verdict) => {
            if (verdict.verdict !== 'allow') return;
            allowed = verdict;
            closing.abort();
          });
          return closing.signal;
        });
        answer = approved
          ? 'approved'
          : signal?.aborted
            ? 'aborted'
            : allowed
              ? 'auto'
              : 'declined';
      } finally {
        if (reviewing) {
          const { line, started, owner, result, stopped } = reviewing;
          if (answer === 'declined') pi.appendEntry(DECLINED_COMMAND, { text: command });
          // Writes the line once: with the verdict, or when the session ends first.
          const finish = (verdict: Verdict) => {
            if (!pending.delete(stopped)) return;
            const ms = Date.now() - started;
            try {
              appendFileSync(logPath, `${JSON.stringify({ ...line, answer, ...verdict, ms })}\n`);
            } catch (error) {
              console.error(`Writing ${logPath} failed:`, error);
            }
          };
          pending.set(stopped, { owner, finish });
          void result.then(finish);
        }
      }
      if (answer === 'auto' && allowed) {
        ctx.ui.notify(
          `Auto review let this command run outside the sandbox: ${allowed.reason}`,
          'info',
        );
      } else if (answer !== 'approved') {
        throw new Error(
          'The command was not approved to run outside the sandbox, so it did not run.',
        );
      }
    },

    // Pi can exit as soon as shutdown handlers finish, without waiting for
    // the provider, so the session's unfinished reviews are logged at once.
    stop(owner: Owner) {
      for (const [stopped, reviewing] of pending) {
        if (reviewing.owner !== owner) continue;
        reviewing.finish({ verdict: 'review', reason: 'session ended', failure: 'session ended' });
        stopped.abort();
      }
    },
  };
}
