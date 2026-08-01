import { useTranslation } from 'react-i18next';

import { SUPPORTED_LANGUAGES } from '../../i18n/index.js';

/** Compact EN/AR toggle — flips i18next's active language, which in turn
 * flips <html dir> and the Bootstrap LTR/RTL stylesheet (see i18n/direction.js).
 * Text-only (no icon) so it matches ThemeToggle's fixed square footprint —
 * see `.sis-topbar-icon-btn` in styles/global.css. */
export default function LanguageSwitcher() {
  const { i18n, t } = useTranslation();
  const other = SUPPORTED_LANGUAGES.find((l) => l.code !== i18n.language) ?? SUPPORTED_LANGUAGES[0];

  return (
    <button
      type="button"
      className="btn btn-sm btn-outline-secondary sis-topbar-icon-btn fw-semibold"
      style={{ fontSize: '0.72rem' }}
      onClick={() => i18n.changeLanguage(other.code)}
      aria-label={t('common.language')}
      title={t('common.language')}
    >
      {other.code.toUpperCase()}
    </button>
  );
}
