// Choosing which messages go to Telegram.
import { texts } from './texts.js';
import { $, el, fill, toast } from './dom.js';
import { request, openDialog, submitDialog } from './dialogs.js';

const MINUTES = [1, 2, 5, 10, 30, 60];

const dialog = $('settings-dialog');
const form = dialog.querySelector('form');
let muted = []; // also holds services that do not exist at the moment

function checkbox(name, label, checked, className = '') {
  const node = el('label', className);
  const input = el('input');
  input.type = 'checkbox';
  input.name = name;
  input.checked = checked;
  node.append(input, el('span', '', label));
  return node;
}

// One switch for the whole group and one for each entry.
function group(name, label, settings, entries = []) {
  const node = el('fieldset');
  const main = checkbox(name, label, settings[name]);
  const subs = entries.map((e) => checkbox(
    e.key, [e.icon, e.name].filter(Boolean).join(' '), !settings.muted.includes(e.key), 'sub',
  ));
  const update = () => {
    for (const sub of subs) sub.firstChild.disabled = !main.firstChild.checked;
  };
  main.firstChild.addEventListener('change', update);
  update();
  node.append(main, ...subs);
  return node;
}

function timing(settings) {
  const node = el('fieldset');
  const label = el('label');
  const select = el('select');
  select.name = 'serviceMinutes';
  for (const n of [...new Set([...MINUTES, settings.serviceMinutes])].sort((a, b) => a - b)) {
    const option = el('option', '', n === 1 ? texts.settingsMinute : fill(texts.settingsMinutesN, { n }));
    option.value = n;
    option.selected = n === settings.serviceMinutes;
    select.append(option);
  }
  label.append(el('span', '', texts.settingsMinutes), select);
  node.append(
    label,
    checkbox('reminders', texts.settingsReminders, settings.reminders),
    checkbox('recovery', texts.settingsRecovery, settings.recovery),
  );
  return node;
}

$('alerts-choose').addEventListener('click', async () => {
  let answer;
  try {
    const res = await fetch('/api/settings', { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    answer = await res.json();
  } catch (err) {
    console.error(err);
    toast(texts.settingsFailed);
    return;
  }
  const { settings, services, backups } = answer;
  muted = settings.muted;
  $('settings-fields').replaceChildren(
    group('raid', texts.settingsRaid, settings),
    group('services', texts.settingsServices, settings, services),
    group('backups', texts.settingsBackups, settings, backups),
    timing(settings),
  );
  openDialog(dialog);
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const inputs = [...form.querySelectorAll('input[type=checkbox]')];
  const isEntry = (input) => input.name.includes('/');
  const shown = inputs.filter(isEntry);
  submitDialog(dialog, async () => {
    await request('PUT', '/api/settings', {
      ...Object.fromEntries(inputs.filter((i) => !isEntry(i)).map((i) => [i.name, i.checked])),
      serviceMinutes: Number(form.elements.serviceMinutes.value),
      muted: [
        ...muted.filter((key) => !shown.some((i) => i.name === key)),
        ...shown.filter((i) => !i.checked).map((i) => i.name),
      ],
    });
    toast(texts.settingsSaved);
  });
});
