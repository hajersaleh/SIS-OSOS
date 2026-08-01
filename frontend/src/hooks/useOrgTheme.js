import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import useApi from './useApi';
import { hexToRgbString, lighten, darken, softTint } from '../utils/color';
import { getStoredTheme, THEME_CHANGE_EVENT } from '../i18n/theme.js';

/**
 * Fetches org branding (name, logo, theme colors) once per session and
 * applies the colors as inline overrides on :root's CSS custom properties —
 * this beats the stylesheet's `:root { --sis-primary: ... }` rule on
 * specificity, so every existing `var(--sis-primary)` usage across the app
 * picks it up with no other code changes.
 *
 * The sidebar and the active-nav highlight deliberately do NOT read
 * `--sis-primary`/`--sis-secondary` — they use their own dedicated tokens
 * (`--sis-sidebar-bg`, `--sis-sidebar-active`, etc., see variables.css) so a
 * theme change has to explicitly re-derive every one of those too, not just
 * the two base brand colors. Hover/dark/light shades and Bootstrap's `-rgb`
 * opacity-utility tuples are computed here rather than requiring an admin to
 * pick 8 separate colors for one brand.
 *
 * In dark mode the sidebar is additionally muted toward black — a raw
 * saturated brand color (fine against a light page) reads as jarringly
 * bright next to an otherwise dark UI, so it's darkened rather than used
 * as-is. Re-derives on every dark/light toggle via THEME_CHANGE_EVENT
 * (see i18n/theme.js), not just once on mount.
 */
export default function useOrgTheme() {
  const api = useApi();
  const [theme, setTheme] = useState(getStoredTheme);
  const { data } = useQuery({
    queryKey: ['org-branding'],
    queryFn: async () => (await api.get('/admin/system/branding')).data?.data,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  useEffect(() => {
    const onThemeChange = (e) => setTheme(e.detail);
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
  }, []);

  useEffect(() => {
    if (!data) return;
    const root = document.documentElement.style;
    const isDark = theme === 'dark';

    const primary = data.themePrimaryColor;
    if (primary) {
      root.setProperty('--sis-primary', primary);
      root.setProperty('--sis-primary-dark', darken(primary, 0.15));
      root.setProperty('--sis-primary-light', lighten(primary, 0.15));
      root.setProperty('--sis-primary-soft', isDark ? 'rgba(255, 255, 255, 0.08)' : softTint(primary));
      root.setProperty('--sis-sidebar-bg', isDark ? darken(primary, 0.65) : primary);
      root.setProperty('--sis-sidebar-hover', isDark ? darken(primary, 0.45) : lighten(primary, 0.12));
      root.setProperty('--bs-primary-rgb', hexToRgbString(primary));
      // Default-styled Bootstrap links/tabs (e.g. every .nav-tabs .nav-link
      // in the app) render this color as plain text. The raw org primary is
      // legible on a light page but reads as near-invisible on the dark
      // surface, so dark mode uses the body-text token instead, with the
      // (already dark-mode-aware) secondary token for the hover state.
      root.setProperty('--bs-link-color', isDark ? 'var(--sis-text)' : primary);
      root.setProperty('--bs-link-hover-color', isDark ? 'var(--sis-secondary-light)' : darken(primary, 0.15));
    }

    const secondary = data.themeSecondaryColor;
    if (secondary) {
      root.setProperty('--sis-secondary', secondary);
      root.setProperty('--sis-secondary-light', lighten(secondary, 0.15));
      root.setProperty('--sis-sidebar-active', isDark ? darken(secondary, 0.3) : secondary);
      root.setProperty('--bs-secondary-rgb', hexToRgbString(secondary));
    }
  }, [data, theme]);

  return data;
}
