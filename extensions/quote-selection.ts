import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Editor, TUI, TuiAltScreen } from '@earendil-works/pi-tui';

// Pi exposes selected text through a private fullscreen renderer method. The editor's private
// setTextInternal moves the cursor to the end; the public setText would drop collapsed pastes.
type SelectionRenderer = Pick<TuiAltScreen, 'getFocusedComponent' | 'resetTextSelection'> & {
  getActiveSelectionText(): unknown;
};
type PromptEditor = Pick<Editor, 'getText' | 'insertTextAtCursor'> & {
  setTextInternal(text: string): void;
};

const hasMethods = (value: object | null | undefined, names: string[]) =>
  !!value && names.every((name) => typeof Reflect.get(value, name) === 'function');
const isSelectionRenderer = (value?: object): value is SelectionRenderer =>
  hasMethods(value, ['getActiveSelectionText', 'getFocusedComponent', 'resetTextSelection']);
const isPromptEditor = (value: object | null): value is PromptEditor =>
  hasMethods(value, ['getText', 'insertTextAtCursor', 'setTextInternal']);

function formatQuote(text: string) {
  const lines = text
    .replace(/^\s*\n|\s+$/g, '')
    .split('\n')
    .map((line) => line.trimEnd());
  const margin = Math.min(...lines.filter(Boolean).map((line) => line.search(/\S/)));
  return lines.map((line) => (line ? `> ${line.slice(margin)}` : '>')).join('\n');
}

export default function quoteSelection(pi: ExtensionAPI) {
  let tui: TUI | undefined;

  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'tui') return;
    // Widget factories receive Pi's live renderer reference.
    ctx.ui.setWidget('quote-selection', (renderer) => {
      tui = renderer;
      return { render: () => [], invalidate() {} };
    });
    ctx.ui.setWidget('quote-selection', undefined);
  });

  pi.registerShortcut('alt+shift+q', {
    description: 'Quote the fullscreen selection into the prompt',
    handler: (ctx) => {
      // The proxy follows renderer switches.
      if (isSelectionRenderer(tui)) {
        const text = tui.getActiveSelectionText();
        // Shortcuts arrive through the focused prompt editor.
        const editor = tui.getFocusedComponent();
        if (typeof text === 'string' && text.trim() && isPromptEditor(editor)) {
          const draft = editor.getText().trimEnd();
          editor.setTextInternal(draft);
          // Bracketed paste collapses long quotes.
          editor.insertTextAtCursor(`${draft && '\n\n'}${formatQuote(text)}\n\n`);
          return tui.resetTextSelection();
        }
      }
      ctx.ui.notify('Select text in fullscreen Pi, then press Alt+Shift+Q.', 'warning');
    },
  });
}
