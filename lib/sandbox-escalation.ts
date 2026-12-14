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
        'Run this command outside the OS sandbox, only after the sandbox blocked it. It runs only once the exact command is approved, unless the policy excludes it from the sandbox.',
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
type Request = { toolCallId: string; prefix: string | undefined };
// `refused` is a request auto review settled without allowing it and without
// the user: in a session without dialogs, or when the review failed.
type Answer = 'approved' | 'declined' | 'aborted' | 'failed' | 'auto' | 'refused';

const NO_UI =
  'Running a command outside the sandbox needs the user to approve it, and this session has no interactive UI to ask, so it did not run.';
const NOT_APPROVED = 'The command was not approved to run outside the sandbox, so it did not run.';

// Wraps the dialog for commands outside the sandbox. Auto review answers each
// request while the dialog asks about it; an allow that comes before the
// user's answer closes the dialog and the command runs, and a review that
// fails before it closes the dialog and refuses the command, so the agent does
// not wait on a user who may be away. Without dialogs, as in print and JSON
// modes, auto review alone answers. The verdict, the answer, and the time
// taken go to `extensions/sandbox-review.jsonl` in Pi's agent directory. Auto
// review sees only requests from a session whose sandbox `runs`: one made
// because the sandbox could not start stays the user's alone.
export function escalationApproval(
  pi: Pick<ExtensionAPI, 'appendEntry' | 'on'>,
  agentDir: string,
  runs: (owner: Owner) => boolean,
) {
  const logPath = join(agentDir, 'extensions', 'sandbox-review.jsonl');
  const recorded = new WeakSet<Owner>();
  // Reviewed requests whose log line is not written yet, by session, each
  // with the write for when the session ends first.
  const pending = new Map<AbortController, { owner: Owner; end: () => void }>();

  // Starts auto review of one request. Its line is written once: when both the
  // verdict and the answer are in, or when the session ends first.
  const review = (
    owner: Owner,
    call: { command: string; justification: string },
    ctx: ApprovalContext,
    signal: AbortSignal | undefined,
    { toolCallId, prefix }: Request,
  ) => {
    const started = Date.now();
    let reviewed: number | undefined;
    let verdict: Verdict | undefined;
    let answer: Answer | undefined;
    const line = {
      at: new Date(started).toISOString(),
      session: owner.getSessionId(),
      toolCallId,
      policy: POLICY_SOURCE,
      model: ctx.model && `${ctx.model.provider}/${ctx.model.id}`,
      thinking: ctx.thinkingLevel,
      ...(prefix ? { prefix } : {}),
    };
    const stopped = new AbortController();
    const write = (logged: Verdict) => {
      if (!pending.delete(stopped)) return;
      const ms = (reviewed ?? Date.now()) - started;
      try {
        appendFileSync(
          logPath,
          `${JSON.stringify({ ...line, answer: answer ?? 'aborted', ...logged, ms })}\n`,
        );
      } catch (error) {
        console.error(`Writing ${logPath} failed:`, error);
      }
    };
    // A verdict already in is logged as it came.
    const end = () =>
      write(verdict ?? { verdict: 'review', reason: 'session ended', failure: 'session ended' });
    pending.set(stopped, { owner, end });
    const verdictArrived = reviewEscalation(
      call,
      ctx,
      signal ? AbortSignal.any([signal, stopped.signal]) : stopped.signal,
    ).then((arrived) => {
      reviewed = Date.now();
      verdict = arrived;
      if (answer) write(arrived);
      return arrived;
    });
    return {
      verdict: verdictArrived,
      answered: () => answer !== undefined,
      answer(value: Answer) {
        answer = value;
        if (verdict) write(verdict);
      },
    };
  };

  // What the agent learns about a request auto review refused.
  const refusal = (verdict: Verdict) =>
    verdict.failure
      ? `Auto review reached no verdict on running this command outside the sandbox (${verdict.failure}), so it did not run.`
      : `Auto review did not allow running this command outside the sandbox: ${verdict.reason}. This session has no interactive UI to ask the user, so it did not run.`;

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

    // Called when the sandbox fails to start, so auto review will not read
    // the input. Reviews still running keep their dialog's answer.
    stopRecording(owner: Owner) {
      recorded.delete(owner);
    },

    async approve(
      command: string,
      justification: string | undefined,
      ctx: ApprovalContext,
      signal: AbortSignal | undefined,
      request: Request,
    ) {
      if (!justification?.trim()) {
        throw new Error(
          'A command outside the sandbox needs a justification to show the user, so it did not run.',
        );
      }
      // Read before any wait: the session may be replaced, and its context
      // made stale, meanwhile. An aborted call is not reviewed.
      const owner = ctx.sessionManager;
      const reviewing =
        signal?.aborted || !runs(owner)
          ? undefined
          : review(owner, { command, justification }, ctx, signal, request);

      if (!ctx.hasUI) {
        if (!reviewing) throw new Error(NO_UI);
        const verdict = await reviewing.verdict;
        // A sandbox that failed to restart meanwhile leaves the request to the
        // user, who cannot be asked here.
        const answer: Answer = signal?.aborted
          ? 'aborted'
          : verdict.verdict === 'allow' && runs(owner)
            ? 'auto'
            : 'refused';
        reviewing.answer(answer);
        if (answer === 'auto') return;
        throw new Error(
          answer === 'aborted' ? NOT_APPROVED : runs(owner) ? refusal(verdict) : NO_UI,
        );
      }

      // Pi settles a dialog in the task that takes the user's answer, so a
      // verdict counts only if it closed the dialog before any answer. A
      // sandbox that failed to restart meanwhile leaves the dialog to the user.
      const closing = new AbortController();
      let closedBy: Verdict | undefined;
      void reviewing?.verdict.then((arrived) => {
        if (reviewing.answered() || !runs(owner)) return;
        if (arrived.verdict === 'allow' || arrived.failure) {
          closedBy = arrived;
          closing.abort();
        }
      });
      // A dialog that fails, or that the call's abort closes, is not the user's
      // answer; neither is one still open when the session ends.
      let answer: Answer = 'failed';
      try {
        const approved = await approveUnsandboxed(
          command,
          justification,
          ctx,
          signal ? AbortSignal.any([signal, closing.signal]) : closing.signal,
        );
        answer = approved
          ? 'approved'
          : signal?.aborted
            ? 'aborted'
            : closedBy
              ? closedBy.verdict === 'allow'
                ? 'auto'
                : 'refused'
              : 'declined';
      } finally {
        if (reviewing) {
          if (answer === 'declined') pi.appendEntry(DECLINED_COMMAND, { text: command });
          reviewing.answer(answer);
        }
      }
      if (answer === 'approved') return;
      if (answer === 'auto' && closedBy) {
        ctx.ui.notify(
          `Auto review let this command run outside the sandbox: ${closedBy.reason}`,
          'info',
        );
        return;
      }
      if (answer === 'refused' && closedBy) {
        ctx.ui.notify(
          `Auto review reached no verdict (${closedBy.failure}), so the command was refused instead of waiting for your answer.`,
          'warning',
        );
        throw new Error(refusal(closedBy));
      }
      throw new Error(NOT_APPROVED);
    },

    // Pi can exit as soon as shutdown handlers finish, without waiting for
    // the provider or the dialog, so the session's reviews not yet logged are
    // logged at once.
    stop(owner: Owner) {
      for (const [stopped, reviewing] of pending) {
        if (reviewing.owner !== owner) continue;
        reviewing.end();
        stopped.abort();
      }
    },
  };
}
