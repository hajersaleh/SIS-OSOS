import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sun, Moon } from 'lucide-react';

import { applyTheme, getStoredTheme } from '../../i18n/theme.js';

export default function ThemeToggle() {
  const { t } = useTranslation();
  const [theme, setTheme] = useState(getStoredTheme);

  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setTheme(next);
  }

  return (
    <button
      type="button"
      className="btn btn-sm btn-outline-secondary sis-topbar-icon-btn"
      onClick={toggle}
      aria-label={t('common.theme')}
      title={theme === 'dark' ? t('common.light') : t('common.dark')}
    >
      {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
    </button>
  );
}
