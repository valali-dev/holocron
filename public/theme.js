// Loaded before the page is drawn, so it never flashes in the wrong theme.
// Without a choice the theme follows the setting of the device. An uploaded
// theme is also kept in the browser, so it is there from the first moment.
(() => {
  const KEY = 'holocron-theme';
  const DATA_KEY = 'holocron-theme-data';
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: light)');
  const load = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const save = (key, value) => {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch { /* storage is blocked, the choice lasts for this visit only */ }
  };

  let chosen = load(KEY);
  let custom = null; // the uploaded theme in use
  let properties = [];
  try { custom = JSON.parse(load(DATA_KEY)); } catch { /* damaged, ignore */ }
  if (custom?.id !== chosen) custom = null;

  const current = () => {
    if (custom) return custom.id;
    if (chosen === 'dark' || chosen === 'light') return chosen;
    return system.matches ? 'light' : 'dark';
  };

  function apply() {
    const base = custom ? custom.base : current();
    root.dataset.theme = base;
    root.dataset.background = custom?.background || (base === 'dark' ? 'stars' : 'panels');
    for (const name of properties) root.style.removeProperty(name);
    properties = Object.entries(custom?.colors || {}).map(([key, value]) => {
      const name = `--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
      root.style.setProperty(name, value);
      return name;
    });
  }

  system.addEventListener('change', apply);
  apply();

  window.holocronTheme = {
    current,
    texts: () => custom?.texts || {},
    // theme: 'dark', 'light' or an uploaded theme
    set(theme) {
      custom = typeof theme === 'string' ? null : theme;
      chosen = custom ? custom.id : theme;
      save(KEY, chosen);
      save(DATA_KEY, custom && JSON.stringify(custom));
      apply();
    },
  };
})();
