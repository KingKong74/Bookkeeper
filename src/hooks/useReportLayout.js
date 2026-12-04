/**
 * hooks/useReportLayout.js — the saved P&L or Balance Sheet layout ('pl' | 'bs') and its save,
 * kept in organisations.settings.reportLayouts.
 */
import { useApp } from '../context/AppContext';
import { updateOrgSetting } from '../lib/supabase';
import { layoutToSave } from '../views/Reports/reportLayout';

export function useReportLayout(kind) {
  const { org, orgSettings, setOrgSettings } = useApp();
  const saved = orgSettings?.reportLayouts?.[kind] ?? null;
  async function save(groups) {
    const value = { ...(orgSettings?.reportLayouts || {}), [kind]: groups ? layoutToSave(groups) : null };
    const settings = await updateOrgSetting(org.id, 'reportLayouts', value);
    setOrgSettings(previous => ({ ...previous, ...settings }));
  }
  return { saved, save };
}

