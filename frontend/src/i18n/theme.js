const THEME_KEY = 'sis.theme';
export const THEME_CHANGE_EVENT = 'sis:theme-changed';

export function getStoredTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Sets both our own [data-theme] (drives --sis-* dark overrides) and
 * Bootstrap 5.3's native [data-bs-theme] (dark variants for components we
 * haven't hand-styled, e.g. dropdowns/modals), persists the choice, and
 * broadcasts a DOM event so hooks that derive theme-dependent inline styles
 * (e.g. useOrgTheme's sidebar colors) can re-run without a page reload. */
export function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-bs-theme', theme);
  localStorage.setItem(THEME_KEY, theme);
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: theme }));
}
