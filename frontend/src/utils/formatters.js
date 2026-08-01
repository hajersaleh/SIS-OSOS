/**
 * Display formatters for dates, currency, GPA, percentages, and text.
 * Pure functions — safe to use anywhere in the UI layer.
 */

const DEFAULT_LOCALE = 'en-US';

/** Parses a value into a Date, returning null when invalid. */
function toDate(value) {
  if (value == null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Formats a date for display.
 * @param {string|number|Date} date
 * @param {'short'|'medium'|'long'|'datetime'|'time'} [format='medium']
 * @param {string} [locale]
 * @returns {string} formatted date, or '—' when invalid/empty
 */
export function formatDate(date, format = 'medium', locale = DEFAULT_LOCALE) {
  const d = toDate(date);
  if (!d) return '—';

  const presets = {
    short: { year: 'numeric', month: '2-digit', day: '2-digit' },
    medium: { year: 'numeric', month: 'short', day: 'numeric' },
    long: { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' },
    datetime: {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    },
    time: { hour: '2-digit', minute: '2-digit' },
  };

  return new Intl.DateTimeFormat(locale, presets[format] || presets.medium).format(d);
}

/**
 * Returns a relative time string ("3 hours ago", "in 2 days").
 * @param {string|number|Date} date
 */
export function formatRelativeTime(date, locale = DEFAULT_LOCALE) {
  const d = toDate(date);
  if (!d) return '—';

  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const diffMs = d.getTime() - Date.now();
  const units = [
    ['year', 1000 * 60 * 60 * 24 * 365],
    ['month', 1000 * 60 * 60 * 24 * 30],
    ['day', 1000 * 60 * 60 * 24],
    ['hour', 1000 * 60 * 60],
    ['minute', 1000 * 60],
    ['second', 1000],
  ];
  for (const [unit, ms] of units) {
    if (Math.abs(diffMs) >= ms || unit === 'second') {
      return rtf.format(Math.round(diffMs / ms), unit);
    }
  }
  return '—';
}

/**
 * Formats a numeric amount as currency.
 * @param {number} amount
 * @param {string} [currency='USD']
 * @param {string} [locale]
 * @returns {string} e.g. "$1,250.00", or '—' when amount is not a number
 */
export function formatCurrency(amount, currency = 'USD', locale = DEFAULT_LOCALE) {
  if (amount == null || Number.isNaN(Number(amount))) return '—';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount));
}

/**
 * Formats a plain number with grouping.
 * @param {number} value
 * @param {number} [decimals=0]
 */
export function formatNumber(value, decimals = 0, locale = DEFAULT_LOCALE) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number(value));
}

/**
 * Formats a GPA to two decimal places (e.g. 3.5 -> "3.50").
 * @param {number} value
 */
export function formatGPA(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return Number(value).toFixed(2);
}

/**
 * Formats a percentage. Accepts either a fraction (0–1) or a whole percent
 * value depending on `isFraction`.
 * @param {number} value
 * @param {boolean} [isFraction=false] treat input as 0–1 fraction
 * @param {number} [decimals=1]
 */
export function formatPercent(value, isFraction = false, decimals = 1) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  const pct = isFraction ? Number(value) * 100 : Number(value);
  return `${pct.toFixed(decimals)}%`;
}

/**
 * Truncates a string to `max` characters, appending an ellipsis.
 * @param {string} str
 * @param {number} [max=50]
 */
export function truncate(str, max = 50) {
  if (!str) return '';
  const s = String(str);
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** Returns initials (max 2 chars) from a full name, for avatars. */
export function getInitials(name) {
  if (!name) return '?';
  const parts = String(name).trim().split(/\s+/);
  const first = parts[0]?.[0] || '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase() || '?';
}

/** Converts a byte count into a human-readable size string. */
export function formatFileSize(bytes) {
  if (bytes == null || Number.isNaN(Number(bytes))) return '—';
  const b = Number(bytes);
  if (b === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(b) / Math.log(1024));
  return `${(b / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
