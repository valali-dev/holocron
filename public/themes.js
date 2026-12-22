// Choosing, uploading and deleting themes in the menu.
import { texts, flatten } from './texts.js';
import { $, el, fill, iconButton, toast } from './dom.js';
import { request, askDelete } from './dialogs.js';

const COLORS = [
  'bg', 'pattern', 'surface', 'surfaceLight', 'edge', 'seam', 'text', 'textMuted', 'title',
  'action', 'actionText', 'data', 'track', 'good', 'warning', 'critical',
];

let themes = [];
let changed = () => {};

export const onThemeChanged = (callback) => { changed = callback; };

function use(theme) {
  window.holocronTheme.set(theme);
  changed();
}

function row(id, name, theme) {
  const node = el('div', 'theme-row');
  const label = el('label');
  const input = el('input');
  input.type = 'radio';
  input.name = 'theme';
  input.checked = window.holocronTheme.current() === id;
  input.addEventListener('change', () => use(theme));
  label.append(input, el('span', '', name));
  node.append(label);
  if (theme !== id) {
    const remove = iconButton('delete', fill(texts.deleteLabel, { name }));
    remove.addEventListener('click', () => {
      askDelete(fill(texts.deleteTitle, { name }), texts.themeDeleteHint, async () => {
        await request('DELETE', `/api/themes/${id}`);
        await loadThemes();
      });
    });
    node.append(remove);
  }
  return node;
}

export function renderThemes() {
  const focused = $('themes').contains(document.activeElement);
  $('themes').replaceChildren(
    row('dark', texts.themeDark, 'dark'),
    row('light', texts.themeLight, 'light'),
    ...themes.map((theme) => row(theme.id, theme.name, theme)),
  );
  // Drawn again after a choice, the keyboard must stay where it was.
  if (focused) $('themes').querySelector('input:checked')?.focus();
}

async function loadThemes() {
  try {
    const res = await fetch('/api/themes');
    if (!res.ok) return;
    themes = await res.json();
  } catch {
    return; // no connection, the theme in use stays
  }
  const current = window.holocronTheme.current();
  if (current !== 'dark' && current !== 'light') {
    // Uploaded again or deleted on another device.
    const theme = themes.find((t) => t.id === current);
    use(theme || document.documentElement.dataset.theme);
  } else renderThemes();
}

$('theme-upload').addEventListener('click', () => $('theme-file').click());

$('theme-file').addEventListener('change', async () => {
  const file = $('theme-file').files[0];
  if (!file) return;
  $('theme-file').value = ''; // so the same file can be chosen again
  $('theme-error').textContent = '';
  let content;
  try {
    content = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
  } catch {
    $('theme-error').textContent = fill(texts.themeNotJson, { file: file.name });
    return;
  }
  try {
    const theme = await request('POST', '/api/themes', content);
    window.holocronTheme.set(theme);
    await loadThemes();
    toast(fill(texts.themeSaved, theme));
  } catch (err) {
    $('theme-error').textContent = err.message;
  }
});

// All colours and texts of the current theme, ready to be changed.
$('theme-template').addEventListener('click', () => {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const template = {
    name: 'My theme',
    version: '1.0',
    base: root.dataset.theme,
    background: root.dataset.background,
    colors: Object.fromEntries(COLORS.map((key) => [
      key, style.getPropertyValue(`--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`).trim(),
    ])),
    texts: Object.fromEntries(flatten(texts)),
  };
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([`${JSON.stringify(template, null, 2)}\n`], { type: 'application/json' }));
  link.download = 'holocron-theme.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

$('menu').addEventListener('toggle', (event) => {
  $('theme-error').textContent = '';
  if (event.newState === 'open') loadThemes();
});

loadThemes();
