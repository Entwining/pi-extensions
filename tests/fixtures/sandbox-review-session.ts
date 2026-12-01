import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { agentDir, prepare, start } from './sandbox-extension';

// Sessions of the sandbox extension, and auto review's log.
export const reviewLog = join(agentDir, 'extensions', 'sandbox-review.jsonl');
export const justification = 'Seatbelt denied the Mach service registration Chromium needs.';
export const echo = { command: 'echo ran', unsandboxed: true, justification };

export function prepareReview() {
  prepare();
  rmSync(reviewLog, { force: true });
}

// The log is written once auto review answers, after the call returns.
export async function logLines(count: number) {
  for (let wait = 0; wait < 100; wait++) {
    const lines = existsSync(reviewLog) ? readFileSync(reviewLog, 'utf8').trim().split('\n') : [];
    if (lines.length >= count) return lines.map((line) => JSON.parse(line));
    await Bun.sleep(10);
  }
  throw new Error(`${reviewLog} did not reach ${count} lines`);
}

export async function reviewSession() {
  const session = start();
  await session.started;
  return session;
}
