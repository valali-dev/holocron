// Loaded before the page is drawn, so it never flashes in the wrong theme.
// Without a choice the theme follows the setting of the device.
(() => {
  const KEY = 'holocron-theme';
  const THEMES = ['dark', 'light'];
  const system = matchMedia('(prefers-color-scheme: light)');
  let chosen = null;
  try { chosen = localStorage.getItem(KEY); } catch { /* storage is blocked */ }

  const current = () => (THEMES.includes(chosen) ? chosen : system.matches ? 'light' : 'dark');
  const apply = () => { document.documentElement.dataset.theme = current(); };
  system.addEventListener('change', apply);
  apply();

  window.holocronTheme = {
    current,
    set(theme) {
      chosen = theme;
      try { localStorage.setItem(KEY, theme); } catch { /* only for this visit */ }
      apply();
    },
  };
})();
