import { isToolCallEventType, type ExtensionAPI } from '@earendil-works/pi-coding-agent';

// Pi's bash tool waits without limit when a call sets no timeout. A command
// that never returns, such as one waiting for input it has no terminal to
// read, then holds the turn until someone ends it. Commands that end on their
// own rarely run this long without a timeout the model chose.
const defaultTimeout = 1800;
const allowLonger = 'Set timeout on a call whose command needs longer.';

export default function bashTimeout(pi: ExtensionAPI) {
  // Pi hands a call's one arguments object to both tool_call and tool_result.
  const defaulted = new WeakSet<object>();
  pi.on('before_agent_start', (event) => {
    (event.systemPromptOptions.toolGuidelines.bash ??= []).push(
      `bash stops a command after ${defaultTimeout} seconds when the call sets no timeout. ${allowLonger}`,
    );
  });
  pi.on('tool_call', (event) => {
    if (!isToolCallEventType('bash', event) || event.input.timeout !== undefined) return;
    event.input.timeout = defaultTimeout;
    defaulted.add(event.input);
  });
  // A custom system prompt or codemode's `only` mode shows the model no rule
  // added above, so the timeout itself also says where its limit came from.
  pi.on('tool_result', (event) => {
    if (!event.isError || !defaulted.has(event.input)) return;
    // Pi ends a timed-out call's error with a line that starts like this; the
    // same words earlier in it are the command's own output.
    const timedOut = `Command timed out after ${defaultTimeout} seconds`;
    const last = event.content.at(-1);
    if (
      last?.type !== 'text' ||
      !last.text.slice(last.text.lastIndexOf('\n') + 1).startsWith(timedOut)
    )
      return;
    const note = `The call set no timeout, so the default of ${defaultTimeout} seconds applied. ${allowLonger}`;
    return { content: [...event.content, { type: 'text', text: note }] };
  });
}
