// Bootstrap's LTR/RTL CSS builds are mutually exclusive full stylesheets, so we
// swap a single <link> tag's href rather than trying to load both (which would
// fight over every rule). `?url` gives Vite's built asset URL for each file
// without injecting either as a side-effect import.
import bootstrapLtrUrl from 'bootstrap/dist/css/bootstrap.min.css?url';
import bootstrapRtlUrl from 'bootstrap/dist/css/bootstrap.rtl.min.css?url';

const DIR_KEY = 'sis.dir';
const LINK_ID = 'sis-bootstrap-css';

export const RTL_LANGS = new Set(['ar']);

export function dirForLanguage(lang) {
  return RTL_LANGS.has(lang) ? 'rtl' : 'ltr';
}

/** Creates (once) or updates the Bootstrap <link>, and sets <html dir>. */
export function applyDirection(dir) {
  let link = document.getElementById(LINK_ID);
  if (!link) {
    link = document.createElement('link');
    link.id = LINK_ID;
    link.rel = 'stylesheet';
    // Inserted first so variables.css/global.css (already injected by the time
    // this runs, since they're static imports evaluated earlier in main.jsx)
    // keep cascading after Bootstrap, same order as the original static import.
    document.head.insertBefore(link, document.head.firstChild);
  }
  link.href = dir === 'rtl' ? bootstrapRtlUrl : bootstrapLtrUrl;

  document.documentElement.dir = dir;
  localStorage.setItem(DIR_KEY, dir);
}

export function getStoredDir(lang) {
  return localStorage.getItem(DIR_KEY) || dirForLanguage(lang);
}
