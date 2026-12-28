import { openIn, receive } from './transfer.ts';

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function status(message = '', error = false) {
  const feedback = byId('feedback');
  feedback.classList.toggle('error', error);
  feedback.textContent = message;
}

// A textarea's value getter converts CR and CRLF to LF. Keep the actual
// converted text for copy and reuse until the next user edit.
export function textareaText(field: HTMLTextAreaElement) {
  let raw: string | undefined;
  field.addEventListener('input', () => { raw = undefined; });
  return {
    read: () => raw ?? field.value,
    write(text: string) {
      field.value = text;
      raw = text;
    },
  };
}

export function copyButton(button: string, target: HTMLElement, read?: () => string) {
  byId(button).addEventListener('click', async () => {
    const field = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;
    const value = read?.() ?? (field ? target.value : target.textContent);
    if (!value) return status('There is nothing to copy yet.', true);
    try {
      await navigator.clipboard.writeText(value);
      status('Copied.');
    } catch {
      if (field) target.select();
      else window.getSelection()?.selectAllChildren(target);
      status('Use your device’s Copy command to copy the selection.', true);
    }
  });
}

// The two-pane converters share the same edit, reuse, reset, transfer and error behavior.
export function converter(actions: Record<string, (input: string) => string>, targets: string[]) {
  const input = byId<HTMLTextAreaElement>('source');
  const output = byId<HTMLTextAreaElement>('result');
  const source = textareaText(input);
  const result = textareaText(output);
  const clearResult = () => {
    result.write('');
    status();
  };
  input.addEventListener('input', clearResult);
  document.querySelectorAll('.stack select').forEach(select => select.addEventListener('change', clearResult));
  for (const [id, transform] of Object.entries(actions)) {
    byId(id).addEventListener('click', () => {
      clearResult();
      try {
        result.write(transform(source.read()));
        status(id === 'validate' ? 'Valid JSON.' : 'Result ready.');
      } catch (error) {
        status(error instanceof Error ? error.message : 'Check your input.', true);
      }
    });
  }
  byId('clear').addEventListener('click', () => {
    source.write('');
    clearResult();
    input.focus();
  });
  byId('reuse').addEventListener('click', () => {
    if (!result.read()) return status('Create a result first.', true);
    source.write(result.read());
    clearResult();
    input.focus();
  });
  copyButton('copy', output, result.read);
  openIn(byId('copy'), targets, () => ({ text: result.read() }));
  receive(({ text = '' }) => source.write(text));
}
