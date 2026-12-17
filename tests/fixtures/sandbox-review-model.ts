import type { Context } from '@earendil-works/pi-ai';
import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';

type ReviewOptions = NonNullable<
  Parameters<ExtensionToolContext['modelRegistry']['streamSimple']>[2]
>;

// A session model for the sandbox reviewer: its reply, or the error its call
// throws, what it waits for before replying, whether it waits until the
// request is aborted instead, and the requests it received.
export function reviewModel() {
  const reviewer = {
    reply: '{"reason": "r", "verdict": "review"}' as string | Error,
    waits: undefined as Promise<unknown> | undefined,
    holds: false,
    requests: [] as { model: unknown; context: Context; options: ReviewOptions }[],
  };
  const modelRegistry = {
    streamSimple: (model: unknown, context: Context, options: ReviewOptions) => {
      reviewer.requests.push({ model, context, options });
      return {
        result: async () => {
          if (reviewer.holds) {
            await new Promise((resolve) =>
              options.signal?.addEventListener('abort', resolve, { once: true }),
            );
            return { stopReason: 'aborted', content: [] };
          }
          await reviewer.waits;
          if (reviewer.reply instanceof Error) throw reviewer.reply;
          return { stopReason: 'stop', content: [{ type: 'text', text: reviewer.reply }] };
        },
      };
    },
  };
  return { reviewer, modelRegistry };
}
