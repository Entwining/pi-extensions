import { expect, test } from 'bun:test';
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionShortcut,
  ExtensionUIContext,
  Theme,
} from '@earendil-works/pi-coding-agent';
import { Editor, type EditorTheme, type TUI } from '@earendil-works/pi-tui';
import quoteSelection from './quote-selection';

function setup(renderer: object, draft: string) {
  const editor = new Editor({} as TUI, {} as EditorTheme);
  const shortcuts = new Map<string, ExtensionShortcut['handler']>();
  const warnings: string[] = [];
  // As in Pi's interactive mode: reading expands collapsed pastes and writing drops them.
  const ui: Pick<ExtensionUIContext, 'setWidget' | 'getEditorText' | 'setEditorText' | 'notify'> = {
    setWidget: (_key, content) =>
      typeof content === 'function' &&
      content({ ...renderer, getFocusedComponent: () => editor } as unknown as TUI, {} as Theme),
    getEditorText: () => editor.getExpandedText(),
    setEditorText: (text) => editor.setText(text),
    notify: (_message, level) => warnings.push(level ?? 'info'),
  };
  quoteSelection({
    on: (_event: string, start: (event: object, ctx: object) => void) =>
      start({}, { mode: 'tui', ui }),
    registerShortcut: (key: string, shortcut: Pick<ExtensionShortcut, 'handler'>) =>
      shortcuts.set(key, shortcut.handler),
  } as unknown as ExtensionAPI);
  editor.insertTextAtCursor(draft);
  const press = () => shortcuts.get('alt+shift+q')?.({ ui } as unknown as ExtensionContext);
  return { editor, warnings, press };
}

function selecting(text: string | undefined) {
  let selection = text;
  return {
    getActiveSelectionText: () => selection,
    resetTextSelection: () => (selection = undefined),
  };
}

test('appends a quote at the end of the draft and keeps its collapsed paste', () => {
  const pi = setup(selecting('\n  \n    first  \n\n      nested\n    last\n \n'), '');
  const log = Array.from({ length: 12 }, (_, i) => `log line ${i}`).join('\n');
  pi.editor.handleInput(`\x1b[200~${log}\x1b[201~`);
  pi.editor.insertTextAtCursor('\nReply\n');
  pi.editor.handleInput('\x1b[A');
  pi.press();
  pi.press();
  const quoted = 'Reply\n\n> first\n>\n>   nested\n> last\n\n';
  expect(pi.editor.getText()).toBe(`[paste #1 +12 lines]\n${quoted}`);
  expect(pi.editor.getExpandedText()).toBe(`${log}\n${quoted}`);
  expect(pi.editor.getCursor()).toEqual({ line: 8, col: 0 });
  expect(pi.warnings).toEqual(['warning']);
});

test.each([
  ['quotes into an empty prompt without a blank line', selecting('quoted'), '', '> quoted\n\n'],
  ['warns and keeps the draft without a selection', selecting(' \n'), 'Draft', 'Draft'],
  ['warns and keeps the draft when Pi hides the selection', {}, 'Draft', 'Draft'],
])('%s', (_name, renderer, draft, text) => {
  const pi = setup(renderer, draft);
  pi.press();
  expect(pi.editor.getText()).toBe(text);
  expect(pi.warnings).toEqual(text === draft ? ['warning'] : []);
});
