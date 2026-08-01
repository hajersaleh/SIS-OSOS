/**
 * Small, dependency-free hex color helpers for deriving theme shades
 * (hover/dark/light variants, rgb tuples for Bootstrap's opacity utilities)
 * from a single admin-picked brand color.
 */

function hexToRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return null;
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

function rgbToHex({ r, g, b }) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[r, g, b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('')}`;
}

/** "#1e3a5f" -> "30, 58, 95" (for --bs-*-rgb custom properties). */
export function hexToRgbString(hex) {
  const rgb = hexToRgb(hex);
  return rgb ? `${rgb.r}, ${rgb.g}, ${rgb.b}` : null;
}

/** Mix toward white (amount 0-1) — used for hover/light shades. */
export function lighten(hex, amount = 0.15) {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  return rgbToHex({
    r: rgb.r + (255 - rgb.r) * amount,
    g: rgb.g + (255 - rgb.g) * amount,
    b: rgb.b + (255 - rgb.b) * amount,
  });
}

/** Mix toward black (amount 0-1) — used for dark/pressed shades. */
export function darken(hex, amount = 0.15) {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  return rgbToHex({ r: rgb.r * (1 - amount), g: rgb.g * (1 - amount), b: rgb.b * (1 - amount) });
}

/** Very light tint toward white — used for "soft" badge/alert backgrounds. */
export function softTint(hex) {
  return lighten(hex, 0.88);
}
