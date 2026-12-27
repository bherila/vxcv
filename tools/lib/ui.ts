export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function status(message = '', error = false) {
  const feedback = byId('feedback');
  feedback.classList.toggle('error', error);
  feedback.textContent = message;
}

export function copyButton(button: string, target: HTMLElement) {
  byId(button).addEventListener('click', async () => {
    const field = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;
    const value = field ? target.value : target.textContent;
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

// The two-pane converters share the same edit, reuse, reset and error behavior.
export function converter(actions: Record<string, (input: string) => string>) {
  const input = byId<HTMLTextAreaElement>('source');
  const output = byId<HTMLTextAreaElement>('result');
  const clearResult = () => {
    output.value = '';
    status();
  };
  input.addEventListener('input', clearResult);
  document.querySelectorAll('.stack select').forEach(select => select.addEventListener('change', clearResult));
  for (const [id, transform] of Object.entries(actions)) {
    byId(id).addEventListener('click', () => {
      clearResult();
      try {
        output.value = transform(input.value);
        status(id === 'validate' ? 'Valid JSON.' : 'Result ready.');
      } catch (error) {
        status(error instanceof Error ? error.message : 'Check your input.', true);
      }
    });
  }
  byId('clear').addEventListener('click', () => {
    input.value = '';
    clearResult();
    input.focus();
  });
  byId('reuse').addEventListener('click', () => {
    if (!output.value) return status('Create a result first.', true);
    input.value = output.value;
    clearResult();
    input.focus();
  });
  copyButton('copy', output);
}
