import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { approveUnsandboxed } from './sandbox-dialog';
import { DECLINED_COMMAND, USER_MESSAGE, judgeEscalation, type Judgment } from './sandbox-judge';
import { POLICY_SOURCE } from './sandbox-judge-policy';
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

type JudgeMode = 'shadow' | 'auto';
const JUDGE_MODES: readonly JudgeMode[] = ['shadow', 'auto'];

function readJudgeMode(path: string): JudgeMode | undefined {
  if (!existsSync(path)) return undefined;
  const config: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const mode = JUDGE_MODES.find((mode) => isDeepStrictEqual(config, { mode }));
  if (!mode) throw new Error(`${path} must hold exactly {"mode": "shadow"} or {"mode": "auto"}.`);
  return mode;
}

type ApprovalContext = Pick<
  ExtensionContext,
  'cwd' | 'hasUI' | 'ui' | 'model' | 'modelRegistry' | 'sessionManager' | 'thinkingLevel'
>;
type Owner = ExtensionContext['sessionManager'];

// Wraps the dialog for commands outside the sandbox. In a session that
// `extensions/sandbox-judge.json` in Pi's agent directory puts in a judge
// mode, the judge answers each request while the dialog asks about it, and the
// verdict, the user's answer, and the time the judge took go to
// `sandbox-judge.jsonl` beside it. In auto mode an allow that comes before the
// user's answer closes the dialog and the command runs. The judge sees only
// requests from a session whose sandbox `runs`: one made because the sandbox
// could not start stays the user's alone.
export function escalationApproval(
  pi: Pick<ExtensionAPI, 'appendEntry' | 'on'>,
  agentDir: string,
  runs: (owner: Owner) => boolean,
) {
  const configPath = join(agentDir, 'extensions', 'sandbox-judge.json');
  const logPath = join(agentDir, 'extensions', 'sandbox-judge.jsonl');
  const modes = new WeakMap<Owner, JudgeMode>();
  // Answered requests whose judgment is still running, by session, each with
  // the write of its log line.
  const pending = new Map<AbortController, { owner: Owner; finish: (verdict: Judgment) => void }>();

  // Only the user's typed messages carry their authority; an extension's or an
  // RPC client's do not. Skills expand after every input handler has run, but
  // each handler receives the text earlier ones returned, so this package
  // loads sandbox.ts before inline-skill-invocation.ts, which rewrites input.
  pi.on('input', (event, ctx) => {
    if (event.source === 'interactive' && modes.has(ctx.sessionManager))
      pi.appendEntry(USER_MESSAGE, { text: event.text });
  });

  return {
    start(ctx: Pick<ExtensionContext, 'sessionManager' | 'ui'>) {
      modes.delete(ctx.sessionManager);
      try {
        const mode = readJudgeMode(configPath);
        if (mode) modes.set(ctx.sessionManager, mode);
      } catch (error) {
        ctx.ui.notify(
          `The sandbox judge is off because ${configPath} could not be read: ${error instanceof Error ? error.message : error}`,
          'warning',
        );
      }
    },

    async approve(
      command: string,
      justification: string | undefined,
      ctx: ApprovalContext,
      signal: AbortSignal | undefined,
      { toolCallId, prefix }: { toolCallId: string; prefix: string | undefined },
    ) {
      let judged:
        | {
            line: object;
            started: number;
            owner: Owner;
            judgment: Promise<Judgment>;
            stopped: AbortController;
          }
        | undefined;
      // A dialog that fails, or that the call's abort closes, is not the user's answer.
      let answer: 'approved' | 'declined' | 'aborted' | 'failed' | 'judge' = 'failed';
      let allowed: Judgment | undefined;
      try {
        const approved = await approveUnsandboxed(command, justification, ctx, signal, (shown) => {
          const mode = modes.get(ctx.sessionManager);
          // An aborted call's dialog closes before the user can answer.
          if (signal?.aborted || !runs(ctx.sessionManager) || !mode) return undefined;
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
          const judgment = judgeEscalation(
            { command, justification: shown },
            ctx,
            signal ? AbortSignal.any([signal, stopped.signal]) : stopped.signal,
          );
          judged = { line, started, owner: ctx.sessionManager, judgment, stopped };
          if (mode !== 'auto') return undefined;
          const closing = new AbortController();
          // Pi settles a dialog in the task that takes the user's answer, so an
          // allow counts only if it closed the dialog before any answer.
          void judgment.then((verdict) => {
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
              ? 'judge'
              : 'declined';
      } finally {
        if (judged) {
          const { line, started, owner, judgment, stopped } = judged;
          if (answer === 'declined') pi.appendEntry(DECLINED_COMMAND, { text: command });
          // Writes the line once: with the verdict, or when the session ends first.
          const finish = (verdict: Judgment) => {
            if (!pending.delete(stopped)) return;
            const ms = Date.now() - started;
            try {
              appendFileSync(logPath, `${JSON.stringify({ ...line, answer, ...verdict, ms })}\n`);
            } catch (error) {
              console.error(`Writing ${logPath} failed:`, error);
            }
          };
          pending.set(stopped, { owner, finish });
          void judgment.then(finish);
        }
      }
      if (answer === 'judge' && allowed) {
        ctx.ui.notify(
          `The sandbox judge let this command run outside the sandbox: ${allowed.reason}`,
          'info',
        );
      } else if (answer !== 'approved') {
        throw new Error(
          'The command was not approved to run outside the sandbox, so it did not run.',
        );
      }
    },

    // Pi can exit as soon as shutdown handlers finish, without waiting for
    // the provider, so the session's unfinished judgments are logged at once.
    stop(owner: Owner) {
      for (const [stopped, judged] of pending) {
        if (judged.owner !== owner) continue;
        judged.finish({ verdict: 'review', reason: 'session ended', failure: 'session ended' });
        stopped.abort();
      }
    },
  };
}
