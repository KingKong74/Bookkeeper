/**
 * hooks/useTheme.js
 * -----------------
 * Manages dark/light mode preference.
 * Reads from localStorage, writes to both localStorage and the DOM.
 * Components never touch document.documentElement directly.
 */

import { useState, useEffect } from 'react';

import { applyTheme, isDarkPref } from '../utils/theme';

const readDark  = isDarkPref;
const applyDark = applyTheme;

export function useTheme() {
  const [dark, setDark] = useState(readDark);

  // Apply on mount
  useEffect(() => { applyDark(dark); }, []); // eslint-disable-line

  function toggle() {
    const next = !dark;
    setDark(next);
    applyDark(next);
  }

  function setTheme(isDark) {
    setDark(isDark);
    applyDark(isDark);
  }

  return { dark, toggle, setTheme };
}
