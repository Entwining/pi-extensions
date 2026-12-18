import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { hash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { approveUnsandboxed } from './sandbox-dialog';
import {
  DECLINED_COMMAND,
  USER_MESSAGE,
  reviewEscalation,
  reviewScope,
  type Verdict,
} from './sandbox-review';
import { POLICY_SOURCE, REVIEW_SYSTEM } from './sandbox-review-policy';
import { Type } from 'typebox';

export const escalationParameters = {
  unsandboxed: Type.Optional(
    Type.Boolean({
      description:
        'Request approval to run this exact command outside the OS sandbox when the sandbox blocks it or is known to prevent it from working.',
    }),
  ),
  justification: Type.Optional(
    Type.String({
      description:
        'Required with unsandboxed. Explain why the command needs to run outside the sandbox.',
    }),
  ),
};

export const escalationGuideline =
  'Use the OS sandbox by default. If it blocks a required bash command, retry with unsandboxed: true and a justification naming the denial. When you know the sandbox will block it (for example, launching Chromium on macOS), request this on the first call.';

type ApprovalContext = Pick<
  ExtensionContext,
  'cwd' | 'hasUI' | 'ui' | 'model' | 'modelRegistry' | 'sessionManager' | 'thinkingLevel'
>;
type Owner = ExtensionContext['sessionManager'];
type Request = { toolCallId: string; prefix: string | undefined };
type Source =
  | 'auto_review'
  | Awaited<ReturnType<typeof approveUnsandboxed>>['source']
  | 'aborted'
  | 'session_end'
  | 'input_changed';
type Allows = { sessionId: string; scope: string; commands: Map<string, string> };

const CANCELLED =
  'Pi cancelled this request before approval. The command did not run. Wait for the user to resume the task.';

// Pi's instructions can change without a change to the upstream revision.
const policySha256 = hash('sha256', REVIEW_SYSTEM);

export function escalationApproval(
  pi: Pick<ExtensionAPI, 'appendEntry' | 'on'>,
  agentDir: string,
  runs: (owner: Owner) => boolean,
) {
  const logPath = join(agentDir, 'extensions', 'sandbox-review.jsonl');
  const recorded = new WeakSet<Owner>();
  const allows = new WeakMap<Owner, Allows>();
  const pending = new Map<AbortController, Owner>();

  function allowsFor(owner: Owner) {
    const sessionId = owner.getSessionId();
    const scope = reviewScope(owner.getBranch());
    const current = allows.get(owner);
    if (current?.scope === scope && current.sessionId === sessionId) return current.commands;
    const commands = new Map<string, string>();
    allows.set(owner, { scope, sessionId, commands });
    return commands;
  }

  // Capture typed input before inline-skill-invocation.ts rewrites it.
  pi.on('input', (event, ctx) => {
    if (event.source === 'interactive' && recorded.has(ctx.sessionManager)) {
      allows.delete(ctx.sessionManager);
      pi.appendEntry(USER_MESSAGE, { text: event.text });
    }
  });

  return {
    start(ctx: Pick<ExtensionContext, 'sessionManager'>) {
      recorded.add(ctx.sessionManager);
      allows.delete(ctx.sessionManager);
    },

    stopRecording(owner: Owner) {
      recorded.delete(owner);
    },

    async approve(
      command: string,
      justification: string | undefined,
      ctx: ApprovalContext,
      signal: AbortSignal | undefined,
      { toolCallId, prefix }: Request,
    ) {
      if (!justification?.trim()) {
        throw new Error(
          'Pi blocked this command because running outside the sandbox needs a justification. Retry with a justification explaining why the sandbox prevents it.',
        );
      }
      if (signal?.aborted) throw new Error(CANCELLED);
      const owner = ctx.sessionManager;
      const sessionId = owner.getSessionId();
      const timestamp = new Date().toISOString();
      const stopped = new AbortController();
      const abort = signal ? AbortSignal.any([signal, stopped.signal]) : stopped.signal;
      let review: Verdict | undefined;
      let reviewStarted: number | undefined;
      let reviewDurationMs: number | undefined;
      let dialogStarted: number | undefined;
      const { model, thinkingLevel } = ctx;
      const finish = (
        decision: 'accept' | 'reject' | 'cancelled',
        source: Source,
        reusedFrom?: string,
      ) => {
        if (!pending.delete(stopped)) return;
        const now = performance.now();
        const line = {
          timestamp,
          sessionId,
          toolCallId,
          decision,
          source,
          reusedFrom,
          ...(reviewStarted !== undefined && {
            provider: model?.provider,
            modelId: model?.id,
            thinkingLevel,
            policy: POLICY_SOURCE,
            policySha256,
            shellCommandPrefix: prefix || undefined,
            reviewDurationMs: reviewDurationMs ?? Math.round(now - reviewStarted),
            ...(review?.failure ? { error: review.failure } : review),
          }),
          dialogDurationMs:
            dialogStarted === undefined ? undefined : Math.round(now - dialogStarted),
        };
        try {
          appendFileSync(logPath, JSON.stringify(line) + '\n');
        } catch (error) {
          console.error(`Writing ${logPath} failed:`, error);
        }
      };
      pending.set(stopped, owner);
      // Pi can exit as soon as shutdown returns, before either await resumes.
      const cancel = () => finish('cancelled', stopped.signal.aborted ? 'session_end' : 'aborted');
      abort.addEventListener('abort', cancel, { once: true });
      const refuse = (source: Source, message: string): never => {
        finish('reject', source);
        throw new Error(message);
      };
      try {
        if (runs(owner)) {
          const cache = allowsFor(owner);
          const key = JSON.stringify([ctx.cwd, command]);
          const reusedFrom = cache.get(key);
          if (reusedFrom !== undefined) return finish('accept', 'auto_review', reusedFrom);

          reviewStarted = performance.now();
          review = await reviewEscalation({ command, justification }, ctx, abort);
          reviewDurationMs = Math.round(performance.now() - reviewStarted);
          if (abort.aborted) throw new Error(CANCELLED);
          // A failed restart leaves even an in-flight request to the user.
          if (runs(owner)) {
            if (review.failure) {
              return refuse(
                'auto_review',
                `Auto review refused this command because it reached no verdict (${review.failure}). It did not run. Retry once if the failure may be temporary. Otherwise, or if the retry fails, continue inside the sandbox or tell the user that auto review is failing.`,
              );
            }
            if (cache !== allowsFor(owner)) {
              return refuse(
                'input_changed',
                'Pi refused this command because the session input changed during review. Check the latest instructions before retrying.',
              );
            }
            if (review.verdict === 'allow') {
              cache.set(key, toolCallId);
              return finish('accept', 'auto_review');
            }
          }
        }

        const reason = runs(owner) ? review?.reason : undefined;
        if (ctx.hasUI) dialogStarted = performance.now();
        const dialog = await approveUnsandboxed(command, justification, ctx, abort, reason);
        if (abort.aborted) throw new Error(CANCELLED);
        if (dialog.source !== 'user') return refuse(dialog.source, dialog.message);
        if (dialog.approved) return finish('accept', 'user');
        finish('reject', 'user');
        if (review) {
          // A shared SDK loader can append the decline to a different session.
          allows.delete(owner);
          pi.appendEntry(DECLINED_COMMAND, { text: command });
        }
        throw new Error(
          'The user declined to run this command outside the sandbox. Do not retry it or an equivalent command unless the user changes that decision.',
        );
      } finally {
        abort.removeEventListener('abort', cancel);
        pending.delete(stopped);
      }
    },

    stop(owner: Owner) {
      allows.delete(owner);
      recorded.delete(owner);
      for (const [stopped, session] of pending) {
        if (session === owner) stopped.abort();
      }
    },
  };
}
