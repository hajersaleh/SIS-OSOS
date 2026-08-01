import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from '../locales/en/translation.json';
import ar from '../locales/ar/translation.json';
import { applyDirection, dirForLanguage, getStoredDir } from './direction.js';

const LANG_KEY = 'sis.lang';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ar', label: 'العربية' },
];

const savedLang = localStorage.getItem(LANG_KEY) || 'en';

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: savedLang,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

// Apply on boot, and keep <html dir>/Bootstrap CSS in sync on every language change.
applyDirection(getStoredDir(savedLang));
i18n.on('languageChanged', (lang) => {
  localStorage.setItem(LANG_KEY, lang);
  applyDirection(dirForLanguage(lang));
});

export default i18n;
