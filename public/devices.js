// Adding, editing and deleting the entries under "Other devices".
import { texts } from './texts.js';
import { $, el, fill } from './dom.js';
import { request, openDialog, submitDialog, askDelete } from './dialogs.js';

const ICONS = ['🌐', '📡', '🍓', '🖥️', '💻', '📱', '🖨️', '📺', '🎮', '📷', '💡', '🔌'];

let devices = [];
let current = null; // the device being edited, null when adding
let changed = () => {};

export const setDevices = (list) => { devices = list; };
export const onDevicesChanged = (callback) => { changed = callback; };

const editor = $('device-dialog');
const form = editor.querySelector('form');

function edit(device) {
  current = device;
  $('device-title').textContent = device ? texts.editDevice : texts.addDevice;
  $('device-save').textContent = device ? texts.save : texts.addDevice;
  for (const name of ['name', 'url', 'description', 'icon']) form.elements[name].value = device?.[name] || '';
  openDialog(editor);
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const device = devices.find((d) => d.id === button.dataset.id);
  if (button.dataset.action === 'add') edit(null);
  else if (device && button.dataset.action === 'edit') edit(device);
  else if (device && button.dataset.action === 'delete') {
    askDelete(fill(texts.deleteTitle, device), texts.deleteHint, async () => {
      await request('DELETE', `/api/devices/${device.id}`);
      changed();
    });
  }
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  submitDialog(editor, async () => {
    const values = Object.fromEntries(new FormData(form));
    if (current) await request('PUT', `/api/devices/${current.id}`, values);
    else await request('POST', '/api/devices', values);
    changed();
  });
});

for (const emoji of ICONS) {
  const button = el('button', '', emoji);
  button.type = 'button';
  button.addEventListener('click', () => { form.elements.icon.value = emoji; });
  $('picks').append(button);
}
