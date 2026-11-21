/**
 * utils/theme.js
 * --------------
 * Single source of truth for applying the colour theme to <html>.
 *
 * Two independent choices:
 *   - mode:    light | dark                (data-theme, pref_dark_mode)
 *   - palette: amber | indigo, chosen separately for each mode
 *              (data-palette, pref_palette_light / pref_palette_dark)
 *
 * Defaults keep the original look: amber in light mode, indigo in dark mode.
 * The palette tokens live in styles/palettes.css.
 */

export const PALETTES = [
  { id: 'amber',  label: 'Amber',  swatch: '#BA7517' },
  { id: 'indigo', label: 'Indigo', swatch: '#6366F1' },
];

const DEFAULT_PALETTE = { light: 'amber', dark: 'indigo' };
const DARK_KEY = 'pref_dark_mode';
const paletteKey = mode => `pref_palette_${mode}`;

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}

export function isDarkPref() {
  return read(DARK_KEY) === 'true';
}

export function getPalette(mode) {
  const v = read(paletteKey(mode));
  return PALETTES.some(p => p.id === v) ? v : DEFAULT_PALETTE[mode];
}

/** Apply mode + that mode's palette to <html> and persist the mode. */
export function applyTheme(dark = isDarkPref()) {
  const el = document.documentElement;
  el.setAttribute('data-theme', dark ? 'dark' : 'light');
  el.setAttribute('data-palette', getPalette(dark ? 'dark' : 'light'));
  write(DARK_KEY, dark ? 'true' : 'false');
}

/** Save a palette for a mode; re-applies immediately if that mode is active. */
export function setPalette(mode, palette) {
  write(paletteKey(mode), palette);
  const activeDark = document.documentElement.getAttribute('data-theme') === 'dark';
  if ((mode === 'dark') === activeDark) applyTheme(activeDark);
}
