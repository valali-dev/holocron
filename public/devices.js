// Adding, editing and deleting the entries under "Other devices".
import { texts } from './texts.js';
import { $, el, fill } from './dom.js';

const ICONS = ['🌐', '📡', '🍓', '🖥️', '💻', '📱', '🖨️', '📺', '🎮', '📷', '💡', '🔌'];

let devices = [];
let current = null; // the device being edited or deleted, null when adding
let changed = () => {};

export const setDevices = (list) => { devices = list; };
export const onDevicesChanged = (callback) => { changed = callback; };

const editor = $('device-dialog');
const remover = $('delete-dialog');
const form = editor.querySelector('form');

function open(dialog) {
  dialog.querySelector('.form-error').textContent = '';
  dialog.showModal();
}

function edit(device) {
  current = device;
  $('device-title').textContent = device ? texts.editDevice : texts.addDevice;
  $('device-save').textContent = device ? texts.save : texts.addDevice;
  for (const name of ['name', 'url', 'description', 'icon']) form.elements[name].value = device?.[name] || '';
  open(editor);
}

async function send(dialog, method, id, body) {
  const button = dialog.querySelector('.buttons button:not([type=button])');
  const error = dialog.querySelector('.form-error');
  error.textContent = '';
  button.disabled = true;
  try {
    const res = await fetch(`/api/devices${id ? `/${id}` : ''}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      error.textContent = (await res.json()).error;
      return;
    }
    dialog.close();
    changed();
  } catch (err) {
    console.error(err);
    error.textContent = texts.saveFailed;
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const device = devices.find((d) => d.id === button.dataset.id);
  if (button.dataset.action === 'add') edit(null);
  else if (!device) return;
  else if (button.dataset.action === 'edit') edit(device);
  else if (button.dataset.action === 'delete') {
    current = device;
    $('delete-title').textContent = fill(texts.deleteTitle, device);
    open(remover);
  }
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  send(editor, current ? 'PUT' : 'POST', current?.id, Object.fromEntries(new FormData(form)));
});

remover.querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault();
  send(remover, 'DELETE', current.id);
});

for (const dialog of [editor, remover]) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
}

for (const emoji of ICONS) {
  const button = el('button', '', emoji);
  button.type = 'button';
  button.addEventListener('click', () => { form.elements.icon.value = emoji; });
  $('picks').append(button);
}
