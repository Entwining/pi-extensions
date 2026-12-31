import { readFileSync } from 'node:fs';
import { plainWords } from './sandbox-exclusion';

export async function readPolicy(configPath: string) {
  const { SandboxRuntimeConfigSchema } = await import('@anthropic-ai/sandbox-runtime');
  let text;
  try {
    text = readFileSync(configPath, 'utf8');
  } catch (error) {
    throw new Error(
      `Cannot read ${configPath} (${error instanceof Error ? error.message : error}).`,
    );
  }
  const json = JSON.parse(text);
  const parsed = SandboxRuntimeConfigSchema.safeParse(json);
  if (!parsed.success) throw new Error(`${configPath} is invalid: ${parsed.error.message}`);
  if (parsed.data.filesystem.disabled) {
    throw new Error(
      `${configPath} sets filesystem.disabled, which would let commands rewrite the policy itself.`,
    );
  }
  if (parsed.data.default === 'allow' || parsed.data.filesystem.default === 'allow') {
    throw new Error(
      `Pi requires writes to be denied by default. Set default and filesystem.default to "deny" in ${configPath} or omit them.`,
    );
  }
  // This package's own setting, which Sandbox Runtime's schema drops.
  const entries: unknown = json.excludedCommands === undefined ? [] : json.excludedCommands;
  const excluded = Array.isArray(entries)
    ? entries.map((entry) => (typeof entry === 'string' ? plainWords(entry) : undefined))
    : [undefined];
  if (!excluded.every((words) => words !== undefined)) {
    throw new Error(
      `${configPath} is invalid: excludedCommands must list commands as strings of plain words, such as "slackcli auth login-auto".`,
    );
  }
  return { config: parsed.data, excluded };
}
