import { readFileSync, rmSync } from 'node:fs';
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

export function logLines() {
  return readFileSync(reviewLog, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

export async function reviewSession() {
  const session = start();
  await session.started;
  return session;
}
