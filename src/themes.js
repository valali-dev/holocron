// Themes uploaded on the page, stored in data/themes.json. The format follows
// the themes of Grimoire: colours and texts, no CSS and no code.
import { InputError, text, createListStore } from './store.js';

const MAX_THEMES = 30;
const COLORS = [
  'bg', 'pattern', 'surface', 'surfaceLight', 'edge', 'seam', 'text', 'textMuted', 'title',
  'action', 'actionText', 'data', 'track', 'good', 'warning', 'critical',
];
const BACKGROUNDS = ['stars', 'panels', 'plain'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function cleanTheme(input) {
  if (!isObject(input)) throw new InputError('This is not a theme file.');
  const name = text(input.name, '"name"', 60);
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!id) throw new InputError('"name" is missing in the theme file.');
  if (id === 'dark' || id === 'light') throw new InputError('"Dark" and "Light" are built in. Choose another "name".');
  if (input.base !== 'dark' && input.base !== 'light') throw new InputError('"base" must be "dark" or "light".');
  if (input.background != null && !BACKGROUNDS.includes(input.background)) {
    throw new InputError(`"background" must be one of: ${BACKGROUNDS.join(', ')}.`);
  }

  const { colors = {}, texts = {} } = input;
  if (!isObject(colors)) throw new InputError('"colors" must be written in { }.');
  for (const [key, value] of Object.entries(colors)) {
    if (!COLORS.includes(key)) throw new InputError(`Unknown colour "${key.slice(0, 40)}".`);
    if (typeof value !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) {
      throw new InputError(`Colour "${key}" must look like #1a2b3c.`);
    }
  }
  if (!isObject(texts)) throw new InputError('"texts" must be written in { }.');
  if (Object.keys(texts).length > 500) throw new InputError('"texts" has too many entries.');
  for (const [key, value] of Object.entries(texts)) {
    if (typeof value !== 'string' || value.length > 300) {
      throw new InputError(`Text "${key.slice(0, 40)}" must be text with at most 300 characters.`);
    }
  }
  return {
    id, name, version: text(input.version, '"version"', 20), base: input.base, background: input.background ?? null, colors, texts,
  };
}

export function createThemeStore(file) {
  const { list, change } = createListStore(file);
  return {
    list,
    // The same name replaces the old version.
    async add(input) {
      const theme = cleanTheme(input);
      return change((themes) => {
        const index = themes.findIndex((t) => t.id === theme.id);
        if (index >= 0) themes[index] = theme;
        else if (themes.length >= MAX_THEMES) throw new InputError(`At most ${MAX_THEMES} themes are possible.`);
        else themes.push(theme);
        return theme;
      });
    },
    remove(id) {
      return change((themes) => {
        const index = themes.findIndex((t) => t.id === id);
        if (index < 0) throw new InputError('This theme no longer exists.', 404);
        return themes.splice(index, 1)[0];
      });
    },
  };
}
