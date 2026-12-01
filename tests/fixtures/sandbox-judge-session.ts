import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentDir, prepare, start } from './sandbox-extension';

// Sessions of the sandbox extension with its judge on, and the judge's log.
export const judgeConfig = join(agentDir, 'extensions', 'sandbox-judge.json');
export const judgeLog = join(agentDir, 'extensions', 'sandbox-judge.jsonl');
export const justification = 'Seatbelt denied the Mach service registration Chromium needs.';
export const echo = { command: 'echo ran', unsandboxed: true, justification };

export function prepareJudge() {
  prepare();
  rmSync(judgeConfig, { force: true });
  rmSync(judgeLog, { force: true });
}

// The log is written once the judge answers, after the call returns.
export async function logLines(count: number) {
  for (let wait = 0; wait < 100; wait++) {
    const lines = existsSync(judgeLog) ? readFileSync(judgeLog, 'utf8').trim().split('\n') : [];
    if (lines.length >= count) return lines.map((line) => JSON.parse(line));
    await Bun.sleep(10);
  }
  throw new Error(`${judgeLog} did not reach ${count} lines`);
}

export async function judgeSession(mode: 'shadow' | 'auto') {
  writeFileSync(judgeConfig, JSON.stringify({ mode }));
  const session = start();
  await session.started;
  return session;
}
