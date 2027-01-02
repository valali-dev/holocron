// What the dialogs have in common: closing, sending changes, asking first.
import { texts } from './texts.js';
import { $ } from './dom.js';

// Sends a change to the server. Throws an error with a text for the page.
export async function request(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    console.error(err);
    throw new Error(texts.saveFailed);
  }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error || texts.saveFailed);
  return answer;
}

export function openDialog(dialog) {
  const error = dialog.querySelector('.form-error');
  if (error) error.textContent = '';
  dialog.showModal();
}

// Runs the action and closes the dialog, or shows in it what went wrong.
export async function submitDialog(dialog, action) {
  const button = dialog.querySelector('.buttons button:not([type=button])');
  const error = dialog.querySelector('.form-error');
  error.textContent = '';
  button.disabled = true;
  try {
    await action();
    dialog.close();
  } catch (err) {
    error.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

let onDelete = null;

export function askDelete(title, hint, action, button = texts.deleteDevice) {
  $('delete-title').textContent = title;
  $('delete-hint').textContent = hint;
  $('delete-button').textContent = button;
  onDelete = action;
  openDialog($('delete-dialog'));
}

$('delete-dialog').querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault();
  submitDialog($('delete-dialog'), onDelete);
});

for (const button of document.querySelectorAll('dialog [data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}
