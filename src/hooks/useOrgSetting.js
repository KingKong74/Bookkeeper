/**
 * hooks/useOrgSetting.js — one key of organisations.settings with its save.
 * Used for small owner-edited records (invoices, bills, surplus plan, statement details)
 * that don't yet warrant their own table.
 */
import { useApp } from '../context/AppContext';
import { updateOrgSetting } from '../lib/supabase';

export function useOrgSetting(key, fallback) {
  const { org, orgSettings, setOrgSettings } = useApp();
  const value = orgSettings?.[key] ?? fallback;
  async function save(next) {
    const resolved = typeof next === 'function' ? next(orgSettings?.[key] ?? fallback) : next;
    setOrgSettings(previous => ({ ...previous, [key]: resolved }));
    const settings = await updateOrgSetting(org.id, key, resolved);
    setOrgSettings(previous => ({ ...previous, ...settings }));
  }
  return [value, save];
}

export const newId = () => (crypto.randomUUID?.() ?? String(Date.now()) + Math.random().toString(16).slice(2));
