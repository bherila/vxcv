import { history, historyKeymap, standardKeymap } from '@codemirror/commands';
import { EditorState, type Extension, type Text } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';

const theme = EditorView.theme({
  '&': { color: 'var(--text)', background: 'transparent', height: '100%' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', font: '.875rem/1.7 var(--font-mono)' },
  '.cm-content': { caretColor: 'var(--text)', padding: '10px 0' },
  '.cm-line': { padding: '0 12px' },
  '.cm-placeholder': { color: 'var(--text-muted)' },
  '.cm-gutters': { background: 'var(--bg)', color: 'var(--text-muted)', borderRight: '1px solid var(--tile-border)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 12px' },
});

// CodeMirror adds its styles through a script. The site's policy allows that
// only for constructed style sheets, which it uses inside a shadow root.
export function editor(host: HTMLElement, label: string, hint: string, extensions: Extension) {
  const setup: Extension = [
    extensions,
    theme,
    history(),
    keymap.of([...standardKeymap, ...historyKeymap]),
    placeholder(hint),
    EditorView.contentAttributes.of({
      'aria-label': label, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off', autocomplete: 'off',
    }),
  ];
  const create = (doc: string | Text = '') => EditorState.create({ doc, extensions: setup });
  const root = host.attachShadow({ mode: 'open' });
  const view = new EditorView({ state: create(), parent: root, root });
  // A new state also drops the undo history, which would keep a large file in memory.
  return { view, load: (doc: string | Text) => view.setState(create(doc)) };
}
